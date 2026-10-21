import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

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
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-comment-toolbar')?.click as () => void)()
  })
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
}

type FT = {
  id: number
  type: string
  contents: string
  color: readonly number[]
  borderWidth: number
  rect: readonly [number, number, number, number]
  font?: { name: string; size: number; color: readonly number[] }
}
const texts = (): Promise<FT[]> =>
  win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.filter((a) => a.type === 'FreeText') : []
  }, doc)
const edit = () => win.evaluate((id) => window.__folioTest?.edit(id), doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__folioTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

test('click with the text tool: a box opens for typing; leaving it saves the text', async () => {
  await open('simple')
  await win.getByTestId('tool-text').click()
  const at = await screen(100, 300)
  await win.mouse.click(at.x, at.y)
  const editor = win.getByTestId('free-text-editor')
  await expect(editor).toBeFocused()
  await editor.pressSequentially('Hello box')
  // Typing never triggers tool keys or deletes the box.
  await editor.press('Backspace')
  await editor.pressSequentially('x')
  await editor.blur()
  await expect.poll(async () => (await texts())[0]?.contents).toBe('Hello box')
  const [ft] = await texts()
  expect(ft).toMatchObject({ borderWidth: 0, font: { name: 'Helv', size: 14, color: [0, 0, 0] } })
  expect(Math.abs((ft?.rect[0] ?? 0) - 100)).toBeLessThan(2)
  expect(await edit()).toMatchObject({ undoLabel: 'Edit Text' })
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
})

test('font, size, colours and border apply to a dragged box', async () => {
  await open('simple')
  await win.getByTestId('tool-text').click()
  await win.getByTestId('text-font').selectOption('TiRo')
  await win.getByTestId('text-size').selectOption('24')
  await win.getByTestId('color-red').click()
  await win.getByTestId('fill-yellow').click()
  await win.getByTestId('border-2').click()
  const a = await screen(100, 300)
  const b = await screen(400, 380)
  await win.mouse.move(a.x, a.y)
  await win.mouse.down()
  await win.mouse.move(b.x, b.y, { steps: 5 })
  await win.mouse.up()
  const editor = win.getByTestId('free-text-editor')
  await expect(editor).toBeFocused()
  await editor.pressSequentially('Styled')
  await win.keyboard.press('Control+Enter')
  await expect.poll(async () => (await texts())[0]?.contents).toBe('Styled')
  const [ft] = await texts()
  expect(ft).toMatchObject({
    borderWidth: 2,
    color: [1, 0.92, 0.23],
    font: { name: 'TiRo', size: 24, color: [0.9, 0.12, 0.12] }
  })
  expect(Math.abs((ft?.rect[2] ?? 0) - 400)).toBeLessThan(3)
})

test('double-click edits an existing box; Esc drops the change', async () => {
  await open('annotated')
  const [ft] = await texts()
  if (!ft) throw new Error('fixture')
  await win.getByTestId('tool-select').click()
  const c = await screen((ft.rect[0] + ft.rect[2]) / 2, (ft.rect[1] + ft.rect[3]) / 2)
  await expect(win.locator(`[data-testid="annot"][data-annot-id="${ft.id}"]`)).toBeAttached()
  await win.mouse.dblclick(c.x, c.y)
  const editor = win.getByTestId('free-text-editor')
  await expect(editor).toHaveValue('Free text note')
  await editor.fill('Changed my mind')
  await editor.press('Escape')
  await expect(editor).toHaveCount(0)
  expect((await texts())[0]?.contents).toBe('Free text note')

  await win.mouse.dblclick(c.x, c.y)
  await win.getByTestId('free-text-editor').fill('Edited in place')
  await win.getByTestId('free-text-editor').blur()
  await expect.poll(async () => (await texts())[0]?.contents).toBe('Edited in place')
})
