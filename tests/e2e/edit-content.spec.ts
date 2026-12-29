import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

/** Opens a fixture and View > Edit Content, then waits for the zoom to settle. */
async function open(name: string): Promise<void> {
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

const objects = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.contentObjects(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)
const search = (needle: string) =>
  win.evaluate(
    async ({ id, needle }) => {
      const r = await window.__papertidyTest?.search(id, needle, 0, 1)
      return r?.ok ? r.value.length : -1
    },
    { id: doc, needle }
  )

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

async function addText(x: number, y: number, text: string): Promise<void> {
  await win.getByTestId('content-tool-text').click()
  const at = await screen(x, y)
  await win.mouse.click(at.x, at.y)
  const editor = win.getByTestId('content-text-editor')
  await expect(editor).toBeFocused()
  await editor.pressSequentially(text)
  await win.keyboard.press('Control+Enter')
}

test('added text is part of the page: searchable, selectable, one undo step', async () => {
  await open('simple')
  await addText(100, 300, 'Added by PaperTidy')
  await expect.poll(async () => (await objects()).map((o) => o.text?.text)).toEqual(['Added by PaperTidy'])
  const [o] = await objects()
  expect(Math.abs((o?.rect[0] ?? 0) - 100)).toBeLessThan(1.5)
  expect(Math.abs((o?.rect[1] ?? 0) - 300)).toBeLessThan(1.5)
  expect(await search('Added by PaperTidy')).toBe(1)
  expect(await edit()).toMatchObject({ undoLabel: 'Add Text' })
  // It's no annotation.
  const annots = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(annots).toBe(0)
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(objects).toEqual([])
  expect(await search('Added by PaperTidy')).toBe(0)
})

test('double-click edits in place; the toolbar restyles the selected box; drag moves; Delete removes', async () => {
  await open('simple')
  await addText(100, 300, 'First words')
  await expect.poll(async () => (await objects()).length).toBe(1)
  const box = win.getByTestId('content-object')
  await box.dblclick()
  const editor = win.getByTestId('content-text-editor')
  await expect(editor).toHaveValue('First words')
  await editor.press('End')
  await editor.pressSequentially(' and more')
  await win.keyboard.press('Control+Enter')
  await expect.poll(async () => (await objects())[0]?.text?.text).toBe('First words and more')
  expect(await edit()).toMatchObject({ undoLabel: 'Edit Text' })

  // Selected (it was just written): a bigger size and centred.
  await win.getByTestId('content-size').selectOption('24')
  await expect.poll(async () => (await objects())[0]?.text?.size).toBe(24)
  await win.getByTestId('content-align-center').click()
  await expect.poll(async () => (await objects())[0]?.text?.align).toBe('center')

  const [before] = await objects()
  const b = await win.getByTestId('content-object').boundingBox()
  if (!b) throw new Error('no box')
  await win.mouse.move(b.x + 10, b.y + 5)
  await win.mouse.down()
  await win.mouse.move(b.x + 90, b.y + 85, { steps: 6 })
  await win.mouse.up()
  await expect
    .poll(async () => ((await objects())[0]?.rect[0] ?? 0) - (before?.rect[0] ?? 0))
    .toBeGreaterThan(40)
  expect(await edit()).toMatchObject({ undoLabel: 'Move' })

  await win.getByTestId('content-object').click()
  await win.keyboard.press('Delete')
  await expect.poll(objects).toEqual([])
  expect(await search('First words')).toBe(0)
})

test('a font that can’t show the text is refused, and Noto Sans can', async () => {
  await open('simple')
  await win.getByTestId('content-tool-text').click()
  const at = await screen(100, 300)
  await win.mouse.click(at.x, at.y)
  const editor = win.getByTestId('content-text-editor')
  await editor.pressSequentially('Привет')
  await win.keyboard.press('Control+Enter')
  await expect(win.getByText(/This font can’t show/)).toBeVisible()
  await expect(editor).toBeVisible()
  expect(await objects()).toEqual([])
  await win.getByTestId('content-font').selectOption('Noto Sans')
  await editor.focus()
  await win.keyboard.press('Control+Enter')
  await expect.poll(async () => (await objects())[0]?.text?.text).toBe('Привет')
  expect((await objects())[0]?.text?.font).toEqual({ kind: 'bundled', id: 'noto-sans' })
  expect(await search('Привет')).toBe(1)
})
