import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: Parameters<typeof fixture>[0]): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-edit-content')?.click as () => void)()
  })
  await expect(win.getByTestId('edit-content-toolbar')).toBeVisible()
  let last = -1
  await expect
    .poll(async () => {
      const z = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? -1
      const still = z === last
      last = z
      return still
    })
    .toBe(true)
}

/** A PNG file of one colour, w × h pixels. */
async function pngFile(w: number, h: number, rgb: [number, number, number]): Promise<string> {
  const mupdf = await loadMupdf()
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
  const px = pm.getPixels()
  for (let i = 0; i < w * h; i++) px.set(rgb, i * 3)
  const path = join(makeTempDir('papertidy-img-'), `img-${w}x${h}.png`)
  writeFileSync(path, pm.asPNG())
  return path
}

const objects = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.contentObjects(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

test('add a picture with a click; resize it in proportion; replace it; delete it', async () => {
  await open('simple')
  await stubDialogs(app, { open: [await pngFile(40, 20, [0, 160, 0])] })
  await win.getByTestId('content-tool-image').click()
  await expect(win.getByTestId('content-tool-image')).toHaveAttribute('aria-pressed', 'true')
  const at = await screen(100, 300)
  await win.mouse.click(at.x, at.y)
  await expect
    .poll(async () => (await objects()).map((o) => [o.source, o.kind]))
    .toEqual([['papertidy', 'image']])
  let [o] = await objects()
  // 200 pt on its long side, at the click.
  expect(o?.rect.map((v) => Math.round(v))).toEqual([100, 300, 300, 400])
  expect(await edit()).toMatchObject({ undoLabel: 'Add Image' })

  const corner = await win.getByTestId('content-handle-corner').boundingBox()
  if (!corner) throw new Error('no handle')
  await win.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await win.mouse.down()
  await win.mouse.move(corner.x + 100, corner.y + 10, { steps: 5 })
  await win.mouse.up()
  await expect.poll(async () => (await objects())[0]?.rect[2] ?? 0).toBeGreaterThan(330)
  ;[o] = await objects()
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = o?.rect ?? []
  expect(Math.abs((x1 - x0) / (y1 - y0) - 2)).toBeLessThan(0.02)
  expect(await edit()).toMatchObject({ undoLabel: 'Resize' })

  await stubDialogs(app, { open: [await pngFile(10, 10, [200, 0, 0])] })
  await win.getByTestId('content-replace-image').click()
  await expect.poll(async () => (await objects())[0]?.id).not.toBe(o?.id)
  const [r] = await objects()
  // A square in the same box: as high as the box, centred.
  expect(Math.abs((r?.rect[3] ?? 0) - (r?.rect[1] ?? 0) - (y1 - y0))).toBeLessThan(0.6)
  expect(Math.abs((r?.rect[0] ?? 0) + (r?.rect[2] ?? 0) - (x0 + x1))).toBeLessThan(0.6)
  expect(await edit()).toMatchObject({ undoLabel: 'Replace Image' })

  await win.getByTestId('content-delete').click()
  await expect.poll(objects).toEqual([])
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(async () => (await objects()).length).toBe(1)
})

test('the page’s own pictures can be dragged and deleted; one inside a group can’t', async () => {
  await open('contentEdit')
  await expect(win.getByTestId('content-object')).toHaveCount(5)
  await expect(win.locator('[data-testid="content-object"][data-editable="false"]')).toHaveCount(1)
  const [big] = await objects()
  const box = await win.locator('[data-testid="content-object"]').first().boundingBox()
  if (!box) throw new Error('no box')
  await win.mouse.move(box.x + 20, box.y + 20)
  await win.mouse.down()
  await win.mouse.move(box.x + 220, box.y + 60, { steps: 6 })
  await win.mouse.up()
  await expect
    .poll(async () => ((await objects())[0]?.rect[0] ?? 0) - (big?.rect[0] ?? 0))
    .toBeGreaterThan(100)
  expect(await edit()).toMatchObject({ undoLabel: 'Move' })
  // Select it again (ids of the page's own pictures change with the page) and delete with the key.
  await win.locator('[data-testid="content-object"]').first().click()
  await win.keyboard.press('Delete')
  await expect.poll(async () => (await objects()).length).toBe(4)
  // The one in a group doesn't take a selection.
  await win.locator('[data-testid="content-object"][data-editable="false"]').click({ force: true })
  await expect(win.getByTestId('content-replace-image')).toHaveCount(0)
})
