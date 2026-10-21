import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-comment-toolbar')?.click as () => void)()
  })
}

type Ink = {
  id: number
  type: string
  color: readonly number[]
  borderWidth: number
  ink?: readonly (readonly (readonly number[])[])[]
}
const inks = (): Promise<Ink[]> =>
  win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.filter((a) => a.type === 'Ink') : []
  }, doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__folioTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

/** Draws through page-space points with many small pointer moves. */
async function stroke(points: readonly [number, number][], steps = 20): Promise<void> {
  const first = points[0]
  if (!first) return
  const start = await screen(first[0], first[1])
  await win.mouse.move(start.x, start.y)
  await win.mouse.down()
  for (const p of points.slice(1)) {
    const s = await screen(p[0], p[1])
    await win.mouse.move(s.x, s.y, { steps })
  }
  await win.mouse.up()
}

test('the pen draws smoothed ink in the pen colour and stays the tool; each stroke undoes on its own', async () => {
  await open()
  await win.getByTestId('tool-pen').click()
  const wave: [number, number][] = []
  for (let x = 100; x <= 300; x += 10) wave.push([x, 300 + 20 * Math.sin(x / 15)])
  await stroke(wave, 5)
  await expect.poll(async () => (await inks()).length).toBe(1)
  const [ink] = await inks()
  expect(ink).toMatchObject({ color: [0.13, 0.4, 0.95], borderWidth: 2 })
  const pts = ink?.ink?.[0] ?? []
  // Smoothed and thinned: far fewer points than the ~100 pointer samples, ends where the stroke ended.
  expect(pts.length).toBeGreaterThan(5)
  expect(pts.length).toBeLessThan(80)
  expect(Math.abs((pts[0]?.[0] ?? 0) - 100)).toBeLessThan(2)
  expect(Math.abs((pts[pts.length - 1]?.[0] ?? 0) - 300)).toBeLessThan(2)

  await expect(win.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true')
  await stroke([
    [100, 400],
    [300, 400]
  ])
  await expect.poll(async () => (await inks()).length).toBe(2)
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => (await inks()).length).toBe(1)
})

test('the eraser cuts strokes where it passes and removes what it covers, in one undo step', async () => {
  await open()
  await win.getByTestId('tool-pen').click()
  await stroke([
    [100, 300],
    [300, 300]
  ])
  await expect.poll(async () => (await inks()).length).toBe(1)
  await win.getByTestId('tool-eraser').click()
  await stroke([
    [200, 270],
    [200, 330]
  ])
  await expect.poll(async () => (await inks())[0]?.ink?.length).toBe(2)
  const [left, right] = (await inks())[0]?.ink ?? []
  expect(Math.max(...(left ?? []).map((p) => p[0] ?? 0))).toBeLessThan(200)
  expect(Math.min(...(right ?? []).map((p) => p[0] ?? 0))).toBeGreaterThan(200)
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).undoLabel, doc)).toBe('Erase')
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => (await inks())[0]?.ink?.length).toBe(1)

  // Rubbing out the whole stroke removes the annotation.
  await stroke(
    [
      [90, 300],
      [310, 300]
    ],
    40
  )
  await expect.poll(async () => (await inks()).length).toBe(0)
})
