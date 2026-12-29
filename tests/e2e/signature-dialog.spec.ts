import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-fill-sign')?.click as () => void)()
  })
  await expect(win.getByTestId('fill-sign-toolbar')).toBeVisible()
}

const library = () => win.evaluate(() => window.papertidy.signatures.list())

/** What a stored payload is, and for pictures the alpha at a few points (fractions of its size). */
const describePayload = (id: string, probes: readonly (readonly [number, number])[] = []) =>
  win.evaluate(
    async ({ id, probes }) => {
      const p = await window.papertidy.signatures.read(id)
      if (p.type === 'strokes')
        return { type: p.type, strokes: p.strokes.length, w: p.width, h: p.height, alpha: [] }
      const bm = await createImageBitmap(new Blob([p.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
      const c = new OffscreenCanvas(bm.width, bm.height)
      const ctx = c.getContext('2d')
      if (!ctx) throw new Error('2d')
      ctx.drawImage(bm, 0, 0)
      const alpha = probes.map(
        ([fx, fy]) =>
          ctx.getImageData(Math.floor(fx * (bm.width - 1)), Math.floor(fy * (bm.height - 1)), 1, 1).data[3]
      )
      return { type: p.type, strokes: 0, w: bm.width, h: bm.height, alpha }
    },
    { id, probes }
  )

test('draw a signature: two smoothed strokes are saved as vectors, and the Sign tool picks it up', async () => {
  await open()
  await win.getByTestId('sign-menu').click()
  await win.getByTestId('sig-add-signature').click()
  const dialog = win.getByTestId('signature-dialog')
  await expect(dialog).toBeVisible()
  await expect(win.getByTestId('sig-save')).toBeDisabled()
  const pad = await win.getByTestId('sig-pad').boundingBox()
  if (!pad) throw new Error('no pad')
  const stroke = async (pts: [number, number][]): Promise<void> => {
    const [first, ...rest] = pts
    if (!first) return
    await win.mouse.move(pad.x + first[0], pad.y + first[1])
    await win.mouse.down()
    for (const [x, y] of rest) await win.mouse.move(pad.x + x, pad.y + y, { steps: 8 })
    await win.mouse.up()
  }
  await stroke([
    [40, 110],
    [120, 40],
    [200, 120],
    [300, 50]
  ])
  await stroke([
    [60, 130],
    [380, 130]
  ])
  await win.getByTestId('sig-ink-blue').click()
  await win.getByTestId('sig-save').click()
  await expect(dialog).toBeHidden()
  const lib = await library()
  expect(lib.entries.map((e) => [e.kind, e.source])).toEqual([['signature', 'draw']])
  const d = await describePayload(lib.entries[0]?.id ?? '')
  expect(d).toMatchObject({ type: 'strokes', strokes: 2 })
  // About 340 × 90 px of drawing at half a point per pixel, plus the pen width.
  expect(d.w).toBeGreaterThan(165)
  expect(d.w).toBeLessThan(180)
  await expect(win.getByTestId('sign-menu')).toHaveAttribute('aria-pressed', 'true')
})

test('type initials in a handwriting font', async () => {
  await open()
  await win.getByTestId('sign-menu').click()
  await win.getByTestId('sig-add-initials').click()
  await win.getByTestId('sig-tab-type').click()
  await win.getByTestId('sig-type-input').fill('GH')
  await win.getByTestId('sig-font-vibes').click()
  await win.getByTestId('sig-save').click()
  await expect(win.getByTestId('signature-dialog')).toBeHidden()
  const [entry] = (await library()).entries
  expect([entry?.kind, entry?.source]).toEqual(['initials', 'type'])
  const d = await describePayload(entry?.id ?? '', [[0, 0]])
  expect(d.type).toBe('image')
  expect(d.h).toBeGreaterThan(100)
  expect(d.alpha).toEqual([0])
})

test('import a photo of a signature: the paper goes transparent, the ink stays', async () => {
  // A 600 × 200 "photo": off-white paper with noise and a blue stroke across the middle.
  const mupdf = await loadMupdf()
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 600, 200], false)
  const px = pm.getPixels()
  let seed = 3
  for (let y = 0; y < 200; y++)
    for (let x = 0; x < 600; x++) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      const n = (seed % 17) - 8
      const ink = y >= 92 && y < 108 && x >= 80 && x < 520
      const i = (y * 600 + x) * 3
      px[i] = ink ? 30 : 236 + n
      px[i + 1] = ink ? 40 : 232 + n
      px[i + 2] = ink ? 150 : 220 + n
    }
  const path = join(makeTempDir('papertidy-sigimg-'), 'signature photo.png')
  writeFileSync(path, pm.asPNG())

  await open()
  await win.getByTestId('sign-menu').click()
  await win.getByTestId('sig-add-signature').click()
  await win.getByTestId('sig-tab-image').click()
  await stubDialogs(app, { open: [path] })
  await win.getByTestId('sig-image-pick').click()
  await expect(win.getByTestId('sig-image-preview')).toBeVisible()
  await win.getByTestId('sig-save').click()
  await expect(win.getByTestId('signature-dialog')).toBeHidden()
  const [entry] = (await library()).entries
  expect(entry?.source).toBe('image')
  // Cropped to the stroke (440 × 16 plus a few pixels); corners clear, middle solid.
  const d = await describePayload(entry?.id ?? '', [
    [0, 0],
    [1, 1],
    [0.5, 0.5]
  ])
  expect(d.w).toBeGreaterThan(440)
  expect(d.w).toBeLessThan(460)
  expect(d.h).toBeLessThan(30)
  expect(d.alpha).toEqual([0, 0, 255])
})

test('delete from the Sign menu, and undo the delete', async () => {
  await open()
  await win.evaluate(() =>
    window.papertidy.signatures.add('signature', 'draw', {
      type: 'strokes',
      width: 100,
      height: 30,
      strokes: [
        [
          [5, 5],
          [95, 25]
        ]
      ],
      color: [0],
      lineWidth: 1.5
    })
  )
  await win.getByTestId('sign-menu').click()
  await expect(win.getByTestId('sig-entry')).toHaveCount(1)
  await win.getByTestId('sig-entry-delete').click()
  await expect(win.getByTestId('sig-entry')).toHaveCount(0)
  await win.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await library()).entries.length).toBe(1)
})
