import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, openCommentToolbar } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string, hasAnnots = true): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  if (hasAnnots) await expect(win.locator('[data-testid="annot"]').first()).toBeAttached()
}

type Annot = {
  id: number
  type: string
  rect: readonly [number, number, number, number]
  line?: readonly (readonly [number, number])[]
}
const annots = (): Promise<Annot[]> =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const find = async (type: string): Promise<Annot> => {
  const a = (await annots()).find((x) => x.type === type)
  if (!a) throw new Error(type)
  return a
}
const byId = async (id: number): Promise<Annot | undefined> => (await annots()).find((x) => x.id === id)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

/** CSS px per page unit at the current zoom. */
const scale = async (): Promise<number> =>
  (((await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1) * 4) / 3

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const s = await scale()
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

async function drag(
  from: { x: number; y: number },
  by: { x: number; y: number },
  opts: { escape?: boolean } = {}
) {
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move(from.x + by.x / 2, from.y + by.y / 2, { steps: 4 })
  await win.mouse.move(from.x + by.x, from.y + by.y, { steps: 4 })
  if (opts.escape) await win.keyboard.press('Escape')
  await win.mouse.up()
}

const shifted = (a: readonly number[], b: readonly number[], dx: number, dy: number, tol = 1.5): boolean =>
  a.length === 4 &&
  b.length === 4 &&
  a.every((v, i) => Math.abs(v + (i % 2 === 0 ? dx : dy) - (b[i] ?? NaN)) <= tol)

test('drag moves an annotation (undoable); Esc cancels a drag; markup does not move', async () => {
  await open('annotated')
  const sq = await find('Square')
  const s = await scale()
  const grab = await screen(sq.rect[0] + 1, (sq.rect[1] + sq.rect[3]) / 2)
  await drag(grab, { x: 100 * s, y: 60 * s })
  await expect.poll(async () => shifted(sq.rect, (await byId(sq.id))?.rect ?? [], 100, 60)).toBe(true)
  expect(await edit()).toMatchObject({ undoLabel: 'Move Annotation' })
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => shifted(sq.rect, (await byId(sq.id))?.rect ?? [], 0, 0)).toBe(true)

  // Esc in the middle of a drag: nothing moves.
  await drag(grab, { x: 80 * s, y: 0 }, { escape: true })
  await win.waitForTimeout(300)
  expect(shifted(sq.rect, (await byId(sq.id))?.rect ?? [], 0, 0)).toBe(true)

  const hl = await find('Highlight')
  const hlAt = await screen((hl.rect[0] + hl.rect[2]) / 2, (hl.rect[1] + hl.rect[3]) / 2)
  await drag(hlAt, { x: 60 * s, y: 60 * s })
  await win.waitForTimeout(300)
  expect(shifted(hl.rect, (await byId(hl.id))?.rect ?? [], 0, 0)).toBe(true)
})

test('a foreign annotation keeps its own look when moved', async () => {
  await open('foreignAnnots')
  const sq = await find('Square')
  const s = await scale()
  await drag(await screen(sq.rect[0] + 1, (sq.rect[1] + sq.rect[3]) / 2), { x: 200 * s, y: 0 })
  await expect.poll(async () => shifted(sq.rect, (await byId(sq.id))?.rect ?? [], 200, 0)).toBe(true)
  const target = await screen(sq.rect[0] + 220, sq.rect[1] + 20)
  const canvas = await win.getByTestId('viewer-canvas').boundingBox()
  const dpr = await win.evaluate(() => window.devicePixelRatio)
  await expect
    .poll(async () =>
      (
        await win.evaluate(({ x, y }) => window.__papertidyTest?.canvasPixel(x, y), {
          x: Math.round((target.x - (canvas?.x ?? 0)) * dpr),
          y: Math.round((target.y - (canvas?.y ?? 0)) * dpr)
        })
      )?.slice(0, 3)
    )
    .toEqual([255, 0, 255])
})

test('handles resize; a line moves its ends; Shift+click selects several and they move together', async () => {
  await open('annotated')
  const sq = await find('Square')
  const s = await scale()
  await win.mouse.click(
    (await screen(sq.rect[0] + 1, sq.rect[1] + 20)).x,
    (await screen(sq.rect[0] + 1, sq.rect[1] + 20)).y
  )
  const se = await win.getByTestId('handle-se').boundingBox()
  if (!se) throw new Error('no handle')
  await drag({ x: se.x + se.width / 2, y: se.y + se.height / 2 }, { x: 50 * s, y: 40 * s })
  // The far corner followed the handle (within a pixel); the near corner stayed.
  await expect
    .poll(async () => {
      const r = (await byId(sq.id))?.rect
      if (!r) return false
      return (
        Math.abs(r[2] - sq.rect[2] - 50) < 1.5 &&
        Math.abs(r[3] - sq.rect[3] - 40) < 1.5 &&
        Math.abs(r[0] - sq.rect[0]) < 1.5
      )
    })
    .toBe(true)
  expect(await edit()).toMatchObject({ undoLabel: 'Resize Annotation' })

  // Two at once: the stamp and the square.
  const stamp = await find('Stamp')
  const st = await screen((stamp.rect[0] + stamp.rect[2]) / 2, (stamp.rect[1] + stamp.rect[3]) / 2)
  await win.keyboard.down('Shift')
  await win.mouse.click(st.x, st.y)
  await win.keyboard.up('Shift')
  expect(await win.evaluate(() => window.__papertidyTest?.annotSelection().ids.length)).toBe(2)
  const sqNow = (await byId(sq.id))?.rect ?? []
  await drag(st, { x: -40 * s, y: 30 * s })
  await expect.poll(async () => shifted(stamp.rect, (await byId(stamp.id))?.rect ?? [], -40, 30)).toBe(true)
  expect(shifted(sqNow, (await byId(sq.id))?.rect ?? [], -40, 30)).toBe(true)
  expect(await edit()).toMatchObject({ undoLabel: 'Move Annotations' })
})

test('a line end is dragged by its handle; arrow keys nudge the selection', async () => {
  await open('simple', false)
  await openCommentToolbar(app, win, doc)
  await win.getByTestId('tool-line').click()
  const a = await screen(100, 300)
  const b = await screen(250, 300)
  await win.mouse.move(a.x, a.y)
  await win.mouse.down()
  await win.mouse.move(b.x, b.y, { steps: 5 })
  await win.mouse.up()
  await expect.poll(async () => (await annots()).length).toBe(1)
  const line = await find('Line')
  const end = await win.getByTestId('handle-end-1').boundingBox()
  if (!end) throw new Error('no end handle')
  const s = await scale()
  await drag({ x: end.x + end.width / 2, y: end.y + end.height / 2 }, { x: 0, y: 80 * s })
  await expect
    .poll(async () => Math.round((await byId(line.id))?.line?.[1]?.[1] ?? 0))
    .toBeGreaterThanOrEqual(379)
  expect(Math.round((await byId(line.id))?.line?.[1]?.[1] ?? 0)).toBeLessThanOrEqual(381)

  // Presses faster than edits land: none is lost (they used to be while the
  // page's annotations reloaded), and a burst into the edge stops at it.
  const before = (await byId(line.id))?.rect ?? []
  const scroll = (): Promise<[number, number] | undefined> =>
    win.evaluate((id) => {
      const v = window.__papertidyTest?.viewer(id)
      return v ? [v.scrollLeft, v.scrollTop] : undefined
    }, doc)
  const scrolled = await scroll()
  for (let i = 0; i < 12; i++) await win.keyboard.press('ArrowRight')
  await win.keyboard.press('Shift+ArrowDown')
  await expect.poll(async () => shifted(before, (await byId(line.id))?.rect ?? [], 12, 10, 0.6)).toBe(true)
  for (let i = 0; i < 30; i++) await win.keyboard.press('Shift+ArrowLeft')
  await expect.poll(async () => Math.abs((await byId(line.id))?.rect[0] ?? NaN)).toBeLessThan(0.6)
  // No press reached the viewer (it would have scrolled).
  expect(await scroll()).toEqual(scrolled)
})
