import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { makePng } from '../support/png'
import { launchApp, makeTempDir, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(userDataDir?: string): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path], ...(userDataDir ? { userDataDir } : {}) })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-comment-toolbar')?.click as () => void)()
  })
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
}

type S = { id: number; type: string; icon: string; rect: readonly [number, number, number, number] }
const stamps = (): Promise<S[]> =>
  win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.filter((a) => a.type === 'Stamp') : []
  }, doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__folioTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

test('a standard stamp is placed where you click, selected, and undoable', async () => {
  await open()
  await win.getByTestId('tool-stamp').click()
  await win.getByTestId('stamp-choice').selectOption('std:Confidential')
  const at = await screen(100, 300)
  await win.mouse.click(at.x, at.y)
  await expect.poll(async () => (await stamps()).length).toBe(1)
  const [s] = await stamps()
  expect(s?.icon).toBe('Confidential')
  expect(Math.round((s?.rect[2] ?? 0) - (s?.rect[0] ?? 0))).toBe(160)
  expect(await win.evaluate(() => window.__folioTest?.annotSelection().ids)).toEqual([s?.id])
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).undoLabel, doc)).toBe('Add Stamp')
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
})

test('a custom image stamp: added from a file, kept in My stamps across restarts, placed in its proportions', async () => {
  const userData = makeTempDir('folio-ud-')
  const file = join(makeTempDir('folio-img-'), 'Signed.png')
  // 120 × 40, green, with a transparent right quarter.
  writeFileSync(
    file,
    makePng(120, 40, (x) => (x < 90 ? [0, 160, 0, 255] : [0, 0, 0, 0]))
  )
  await open(userData)
  await stubDialogs(app, { open: [file] })
  await win.getByTestId('tool-stamp').click()
  await win.getByRole('button', { name: 'Add image stamp' }).click()
  await expect(win.getByTestId('stamp-choice').locator('optgroup[label="My stamps"] option')).toHaveText([
    'Signed'
  ])

  const at = await screen(100, 300)
  await win.mouse.click(at.x, at.y)
  await expect.poll(async () => (await stamps()).length).toBe(1)
  const [s] = await stamps()
  const w = (s?.rect[2] ?? 0) - (s?.rect[0] ?? 0)
  const h = (s?.rect[3] ?? 0) - (s?.rect[1] ?? 0)
  expect(Math.round(w)).toBe(200)
  expect(w / h).toBeCloseTo(3, 1)
  // The image is on the page: green in its left part.
  const p = await screen((s?.rect[0] ?? 0) + 20, (s?.rect[1] ?? 0) + h / 2)
  const canvas = await win.getByTestId('viewer-canvas').boundingBox()
  const dpr = await win.evaluate(() => window.devicePixelRatio)
  await expect
    .poll(async () =>
      (
        await win.evaluate(({ x, y }) => window.__folioTest?.canvasPixel(x, y), {
          x: Math.round((p.x - (canvas?.x ?? 0)) * dpr),
          y: Math.round((p.y - (canvas?.y ?? 0)) * dpr)
        })
      )?.slice(0, 3)
    )
    .toEqual([0, 160, 0])

  await app.close()
  await open(userData)
  await win.getByTestId('tool-stamp').click()
  await expect(win.getByTestId('stamp-choice').locator('optgroup[label="My stamps"] option')).toHaveText([
    'Signed'
  ])
  await win.getByTestId('stamp-choice').selectOption({ label: 'Signed' })
  await win.getByRole('button', { name: 'Remove this stamp' }).click()
  await expect(win.getByTestId('stamp-choice').locator('optgroup[label="My stamps"]')).toHaveCount(0)
})

test('a file that is not an image is refused with a message', async () => {
  await open()
  const file = join(makeTempDir('folio-img-'), 'fake.png')
  writeFileSync(file, 'not really a picture')
  await stubDialogs(app, { open: [file] })
  await win.getByTestId('tool-stamp').click()
  await win.getByRole('button', { name: 'Add image stamp' }).click()
  await expect(win.getByText('Only PNG and JPEG images can be stamps.')).toBeVisible()
})
