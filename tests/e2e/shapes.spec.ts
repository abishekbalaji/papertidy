import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, openCommentToolbar } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await openCommentToolbar(app, win, doc)
}

const annots = (page = 0) =>
  win.evaluate(
    async ({ id, page }) => {
      const r = await window.__papertidyTest?.pageAnnotations(id, page)
      return r?.ok ? r.value : []
    },
    { id: doc, page }
  )
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

/** Screen point of a page-space point on page `page` (unrotated view). */
async function screen(page: number, x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator(`[data-testid="page-slot"][data-page="${page}"]`).boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  if (!slot) throw new Error('page not on screen')
  const s = (zoom * 4) / 3
  return { x: slot.x + x * s, y: slot.y + y * s }
}

async function drag(page: number, a: [number, number], b: [number, number], shift = false): Promise<void> {
  const from = await screen(page, a[0], a[1])
  const to = await screen(page, b[0], b[1])
  if (shift) await win.keyboard.down('Shift')
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 3 })
  await win.mouse.move(to.x, to.y, { steps: 3 })
  await win.mouse.up()
  if (shift) await win.keyboard.up('Shift')
}

async function clickAt(page: number, p: [number, number], clickCount = 1): Promise<void> {
  const s = await screen(page, p[0], p[1])
  await win.mouse.click(s.x, s.y, { clickCount })
}

const near = (a: readonly number[] | undefined, b: readonly number[], tol = 2) =>
  a !== undefined && a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= tol)

test('rectangle by dragging: drawn where dragged, selected, tool back to Select; width and fill apply', async () => {
  await open('simple')
  await win.getByTestId('tool-rect').click()
  await win.getByTestId('width-4').click()
  await win.getByTestId('fill-blue').click()
  await drag(0, [100, 300], [250, 400])
  await expect.poll(async () => (await annots()).length).toBe(1)
  const [r] = await annots()
  expect(r).toMatchObject({ type: 'Square', borderWidth: 4, interiorColor: [0.13, 0.4, 0.95] })
  // The rect includes half the stroke on each side.
  expect(near(r?.rect, [98, 298, 252, 402], 3)).toBe(true)
  expect(await win.evaluate(() => window.__papertidyTest?.annotSelection().ids)).toEqual([r?.id])
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
  expect(await edit()).toMatchObject({ undoLabel: 'Add Rectangle' })
  // A click without a drag draws nothing.
  await win.getByTestId('tool-rect').click()
  await clickAt(0, [400, 500])
  await win.waitForTimeout(200)
  expect(await annots()).toHaveLength(1)
})

test('Shift makes circles and 45° lines; the arrow gets an arrowhead', async () => {
  await open('simple')
  await win.getByTestId('tool-ellipse').click()
  await drag(0, [100, 300], [200, 340], true)
  await expect.poll(async () => (await annots()).length).toBe(1)
  const [c] = await annots()
  const w = (c?.rect[2] ?? 0) - (c?.rect[0] ?? 0)
  const h = (c?.rect[3] ?? 0) - (c?.rect[1] ?? 0)
  expect(Math.abs(w - h)).toBeLessThan(1)

  await win.getByTestId('tool-line').click()
  await drag(0, [100, 500], [300, 507], true)
  await expect.poll(async () => (await annots()).length).toBe(2)
  const line = (await annots())[1]?.line
  expect(Math.abs((line?.[0][1] ?? 0) - (line?.[1][1] ?? 1))).toBeLessThan(0.5)

  await win.getByTestId('tool-arrow').click()
  await drag(0, [100, 420], [300, 460])
  await expect.poll(async () => (await annots()).length).toBe(3)
  expect((await annots())[2]).toMatchObject({
    type: 'Line',
    lineEndings: { start: 'None', end: 'OpenArrow' }
  })
  expect(await edit()).toMatchObject({ undoLabel: 'Add Line' })
})

test('polygon by clicks, closed on the first vertex; polyline finishes with a double-click; Esc cancels', async () => {
  await open('simple')
  await win.getByTestId('tool-polygon').click()
  await clickAt(0, [100, 300])
  await clickAt(0, [200, 300])
  await clickAt(0, [150, 380])
  await expect(win.getByTestId('draft-layer')).toBeVisible()
  await clickAt(0, [101, 301])
  await expect.poll(async () => (await annots()).length).toBe(1)
  expect((await annots())[0]).toMatchObject({ type: 'Polygon' })
  expect((await annots())[0]?.vertices).toHaveLength(3)

  await win.getByTestId('tool-polyline').click()
  await clickAt(0, [300, 300])
  await clickAt(0, [350, 350])
  await clickAt(0, [400, 300])
  await clickAt(0, [400, 300])
  await expect.poll(async () => (await annots()).length).toBe(2)
  expect((await annots())[1]?.vertices).toHaveLength(3)

  await win.getByTestId('tool-polyline').click()
  await clickAt(0, [300, 400])
  await clickAt(0, [350, 430])
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('draft-layer')).toHaveCount(0)
  // Still the polyline tool; Enter finishes a new one.
  await clickAt(0, [300, 450])
  await clickAt(0, [380, 480])
  await win.keyboard.press('Enter')
  await expect.poll(async () => (await annots()).length).toBe(3)
})

test('drawing on a /Rotate 90 page lands where it was drawn', async () => {
  await open('rotatedCropped')
  await win.getByTestId('page-input').fill('2')
  await win.getByTestId('page-input').press('Enter')
  await expect(win.getByTestId('page-indicator')).toContainText('2 /')
  await win.getByTestId('tool-rect').click()
  // Page space of a /Rotate 90 page is 792 × 612 with the rotation applied: what the screen shows.
  await drag(1, [100, 100], [300, 200])
  await expect.poll(async () => (await annots(1)).length).toBe(1)
  expect(near((await annots(1))[0]?.rect, [99, 99, 301, 201], 3)).toBe(true)
})

test('a polygon’s vertices: drag one, undo; nudge one from the keyboard (M21)', async () => {
  // open() is already in Comment mode, settled (another click would re-fit the page).
  await open('simple')
  await win.getByTestId('tool-polygon').click()
  await clickAt(0, [100, 400])
  await clickAt(0, [200, 400])
  await clickAt(0, [150, 480])
  await clickAt(0, [101, 401])
  await expect.poll(async () => (await annots()).length).toBe(1)
  const id = (await annots())[0]?.id ?? -1
  // A new shape is selected, the tool back to Select.
  await expect.poll(() => win.evaluate(() => window.__papertidyTest?.annotSelection().ids)).toEqual([id])
  // Vertex handles, no box handles.
  await expect(win.getByTestId('handle-vertex-2')).toBeVisible()
  await expect(win.getByTestId('handle-se')).toHaveCount(0)

  // Drag the third vertex down and right.
  const h = await win.getByTestId('handle-vertex-2').boundingBox()
  if (!h) throw new Error('no handle')
  const to = await screen(0, 190, 540)
  await win.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await win.mouse.down()
  await win.mouse.move(to.x, to.y, { steps: 6 })
  await expect(win.getByTestId('vertices-preview')).toBeVisible()
  await win.mouse.up()
  await expect.poll(async () => (await annots())[0]?.vertices?.[2]?.[1] ?? 0).toBeGreaterThan(520)
  expect((await edit())?.undoLabel).toBe('Move Vertex')
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => Math.round((await annots())[0]?.vertices?.[2]?.[1] ?? 0)).toBe(480)

  // Keyboard: Shift+→ moves the focused vertex 10 pt (selected again by its top edge).
  await clickAt(0, [150, 400])
  await expect(win.getByTestId('handle-vertex-0')).toBeVisible()
  await win.getByTestId('handle-vertex-0').focus()
  await win.keyboard.press('Shift+ArrowRight')
  await expect.poll(async () => Math.round((await annots())[0]?.vertices?.[0]?.[0] ?? 0)).toBe(110)
})
