import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

/** Opens a fixture and View > Fill & Sign, then waits for the zoom to settle. */
async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-fill-sign')?.click as () => void)()
  })
  await expect(win.getByTestId('fill-sign-toolbar')).toBeVisible()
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

type A = {
  id: number
  type: string
  contents: string
  intent?: string
  color: readonly number[]
  borderWidth: number
  rect: readonly [number, number, number, number]
  font?: { name: string; size: number; color: readonly number[] }
}
const annots = (): Promise<A[]> =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

async function clickAt(x: number, y: number): Promise<void> {
  const p = await screen(x, y)
  await win.mouse.click(p.x, p.y)
}

test('typewriter text: click and type; the box fits the text; an empty one is dropped', async () => {
  await open('simple')
  await win.getByTestId('tool-fs-text').click()
  await clickAt(100, 300)
  const editor = win.getByTestId('free-text-editor')
  await expect(editor).toBeFocused()
  await editor.pressSequentially('Grace Hopper')
  // Clicking elsewhere saves it and starts the next one; the tool stays.
  await clickAt(100, 400)
  await expect(editor).toBeFocused()
  await expect
    .poll(async () => (await annots()).find((a) => a.contents === 'Grace Hopper')?.intent)
    .toBe('FreeTextTypeWriter')
  // Esc on the empty new one removes it.
  await win.keyboard.press('Escape')
  await expect.poll(async () => (await annots()).length).toBe(1)
  const [t] = await annots()
  expect(t).toMatchObject({ type: 'FreeText', borderWidth: 0, color: [], font: { name: 'Helv', size: 12 } })
  const [x0, y0, x1, y1] = t?.rect ?? [0, 0, 0, 0]
  expect(Math.abs(x0 - 100)).toBeLessThan(2)
  expect(Math.abs(y0 + 7.2 - 300)).toBeLessThan(2)
  expect(x1 - x0).toBeGreaterThan(65)
  expect(x1 - x0).toBeLessThan(85)
  expect(y1 - y0).toBeLessThan(20)
  await expect(win.getByTestId('tool-fs-text')).toHaveAttribute('aria-pressed', 'true')
  // Esc again leaves the tool: one or two presses (the first clears the new box's
  // selection when it has one). One more would leave Fill & Sign (M19), so stop at Select.
  await expect
    .poll(async () => {
      if ((await win.getByTestId('tool-select').getAttribute('aria-pressed')) === 'true') return true
      await win.keyboard.press('Escape')
      return false
    })
    .toBe(true)
})

test('date, check mark, cross and dot each go where clicked, one undo step each', async () => {
  await open('simple')
  const today = await win.evaluate(() =>
    new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })
  )
  for (const [tool, x] of [
    ['fs-date', 100],
    ['fs-check', 250],
    ['fs-cross', 300],
    ['fs-dot', 350]
  ] as const) {
    await win.getByTestId(`tool-${tool}`).click()
    await clickAt(x, 500)
  }
  await expect
    .poll(async () => (await annots()).map((a) => a.type))
    .toEqual(['FreeText', 'Ink', 'Ink', 'Circle'])
  const [date, check, cross, dot] = await annots()
  expect(date?.contents).toBe(today)
  for (const [a, x] of [
    [check, 250],
    [cross, 300],
    [dot, 350]
  ] as const) {
    const [ax0, ay0, ax1, ay1] = a?.rect ?? [0, 0, 0, 0]
    expect(Math.abs((ax0 + ax1) / 2 - x)).toBeLessThan(2)
    expect(Math.abs((ay0 + ay1) / 2 - 500)).toBeLessThan(2)
  }
  expect(await edit()).toMatchObject({ undoLabel: expect.stringMatching(/^Add/) })
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(async () => (await annots()).length).toBe(3)
})

test('with a Fill & Sign tool, placed items can be dragged, resized in size and recoloured', async () => {
  await open('simple')
  await win.getByTestId('tool-fs-date').click()
  await clickAt(100, 500)
  await expect.poll(async () => (await annots()).length).toBe(1)
  const [before] = await annots()
  // Still in the date tool: dragging the date moves it instead of adding another.
  const a = await screen((before?.rect[0] ?? 0) + 10, (before?.rect[1] ?? 0) + 6)
  await win.mouse.move(a.x, a.y)
  await win.mouse.down()
  await win.mouse.move(a.x + 60, a.y + 30, { steps: 6 })
  await win.mouse.up()
  await expect
    .poll(async () => (await annots())[0]?.rect[0] ?? 0)
    .toBeGreaterThan((before?.rect[0] ?? 0) + 30)
  expect(await annots()).toHaveLength(1)
  // It's selected: A+ and a colour apply to it.
  await win.getByRole('button', { name: 'Larger text' }).click()
  await expect.poll(async () => (await annots())[0]?.font?.size).toBe(14)
  await expect(win.getByTestId('fill-size')).toHaveText('14 pt')
  await win.getByTestId('fill-color-blue').click()
  await expect.poll(async () => (await annots())[0]?.font?.color).toEqual([0.1, 0.2, 0.6])
})

test('Fill & Sign and the Comment toolbar replace each other', async () => {
  await open('simple')
  await win.getByTestId('tool-fs-check').click()
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-comment-toolbar')?.click as () => void)()
  })
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
  await expect(win.getByTestId('fill-sign-toolbar')).toBeHidden()
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
  await win.getByRole('button', { name: 'Fill & Sign' }).click()
  await expect(win.getByTestId('fill-sign-toolbar')).toBeVisible()
  await expect(win.getByTestId('comment-toolbar')).toBeHidden()
})
