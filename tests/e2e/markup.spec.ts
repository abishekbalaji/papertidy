import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, openCommentToolbar } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(path: string, args: string[] = []): Promise<void> {
  app = await launchApp({ args: [path, ...args] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-markup-'), 'doc.pdf')
  copyFileSync(fixture(name).path, path)
  return path
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

/** Client point of a character, once its page text has loaded. */
async function at(page: number, line: number, char: number, edge: 'start' | 'center' | 'end' = 'center') {
  const get = () =>
    win.evaluate(
      ({ doc, page, line, char, edge }) =>
        window.__papertidyTest?.charPoint(doc, page, line, char, edge) ?? null,
      { doc, page, line, char, edge }
    )
  await expect.poll(async () => (await get()) !== null).toBe(true)
  const p = await get()
  if (!p) throw new Error('no point')
  return p
}

async function drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 })
  await win.mouse.move(to.x, to.y, { steps: 4 })
  await win.mouse.up()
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

test('select text, then Highlight: one highlight in yellow with the author, selected, undoable; it survives save', async () => {
  const path = copyOf('simple')
  await open(path)
  await win.evaluate(() => window.papertidy.settings.update({ annotationAuthor: 'E2E Tester' }))
  await openCommentToolbar(app, win, doc)

  // "Hello Folio": line 0, characters 0..10.
  await drag(await at(0, 0, 0, 'start'), await at(0, 0, 10, 'end'))
  await expect(win.getByTestId('selection-overlay')).toBeVisible()
  await win.getByTestId('tool-highlight').click()

  await expect.poll(async () => (await annots()).length).toBe(1)
  const [hl] = await annots()
  expect(hl).toMatchObject({ type: 'Highlight', author: 'E2E Tester', color: [1, 0.92, 0.23] })
  expect(hl?.quads).toHaveLength(1)
  // It covers the words: the quad spans "H" to "o".
  const h = await at(0, 0, 0, 'center')
  const o = await at(0, 0, 10, 'center')
  const box = await win.locator(`[data-testid="annot"][data-annot-id="${hl?.id}"]`).boundingBox()
  expect(box && h.x > box.x && o.x < box.x + box.width).toBe(true)
  await expect(win.getByTestId('selection-overlay')).toHaveCount(0)
  expect((await win.evaluate(() => window.__papertidyTest?.annotSelection().ids))?.[0]).toBe(hl?.id)
  // The tool stays Select (Acrobat: marking up a selection doesn't change tools).
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
  expect(await edit()).toMatchObject({ undoLabel: 'Add Highlight', dirty: true })

  await win.keyboard.press('Control+Z')
  await expect.poll(async () => (await annots()).length).toBe(0)
  await win.keyboard.press('Control+Y')
  await expect.poll(async () => (await annots()).length).toBe(1)

  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  await app.close()
  await open(path)
  await expect
    .poll(async () => (await annots()).map((a) => [a.type, a.author]))
    .toEqual([['Highlight', 'E2E Tester']])
})

test('the Underline tool marks up whatever is dragged over, in the chosen colour; Esc returns to Select', async () => {
  await open(fixture('simple').path)
  await openCommentToolbar(app, win, doc)
  await win.getByTestId('tool-underline').click()
  await expect(win.getByTestId('tool-underline')).toHaveAttribute('aria-pressed', 'true')
  await win.getByTestId('color-red').click()
  // "quick brown": line 1, characters 4..14.
  await drag(await at(0, 1, 4, 'start'), await at(0, 1, 14, 'end'))
  await expect.poll(async () => (await annots()).map((a) => a.type)).toEqual(['Underline'])
  expect((await annots())[0]?.color).toEqual([0.9, 0.12, 0.12])
  // Still the Underline tool: a second drag adds a second one.
  await drag(await at(0, 1, 20, 'start'), await at(0, 1, 24, 'end'))
  await expect.poll(async () => (await annots()).length).toBe(2)
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
})

test('a highlight across a page break is one undo step with one highlight per page', async () => {
  await open(fixture('simple').path)
  await openCommentToolbar(app, win, doc)
  await win.getByTestId('zoom-select').selectOption('0.5')
  await win.getByTestId('tool-highlight').click()
  await drag(await at(0, 2, 0, 'start'), await at(1, 0, 10, 'end'))
  await expect.poll(async () => [(await annots(0)).length, (await annots(1)).length]).toEqual([1, 1])
  expect(await edit()).toMatchObject({ undoLabel: 'Add Highlight' })
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => [(await annots(0)).length, (await annots(1)).length]).toEqual([0, 0])
})

test('tool keys work while the Comment toolbar is open, never while typing', async () => {
  await open(fixture('simple').path)
  await win.getByTestId('viewer-scroll').click({ position: { x: 5, y: 5 } })
  await win.keyboard.press('h')
  await expect(win.getByTestId('comment-toolbar')).toHaveCount(0) // closed: H does nothing
  await menu('view-comment-toolbar')
  // The menu reaches the renderer over IPC: wait for the toolbar before typing.
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
  await win.keyboard.press('h')
  await expect(win.getByTestId('tool-highlight')).toHaveAttribute('aria-pressed', 'true')
  await win.keyboard.press('v')
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
  await menu('edit-find')
  await win.getByTestId('find-input').pressSequentially('hu')
  await expect(win.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true')
})
