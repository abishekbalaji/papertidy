import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Bookmark editing (M16): add from the view and from selected text, rename,
// drag to nest, move with the keyboard, delete, undo. Engine side:
// tests/engine/bookmarks.test.ts.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await win.getByRole('tab', { name: 'Bookmarks' }).click()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

type Shape = string | [string, Shape[]]
const outline = (): Promise<Shape[]> =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.outline(id)
    type N = { readonly title: string; readonly children: readonly N[] }
    const conv = (ns: readonly N[]): Shape[] =>
      ns.map((n) => (n.children.length ? [n.title, conv(n.children)] : n.title))
    return r?.ok ? conv(r.value) : []
  }, doc)
const row = (path: string) => win.locator(`[data-testid="bookmark-row"][data-path="${path}"]`)

test('add from the view (renamed in place) and from selected text; undo removes it', async () => {
  await open('outlineStyled')
  // Go to page 3, then Document > Add Bookmark.
  await win.getByTestId('page-input').fill('3')
  await win.getByTestId('page-input').press('Enter')
  await menu('doc-add-bookmark')
  const box = win.getByTestId('bookmark-rename')
  await expect(box).toHaveValue('Page 3')
  await box.fill('My place')
  await box.press('Enter')
  await expect.poll(outline).toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web', 'My place'])
  const target = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.outline(id)
    return r?.ok ? r.value[4]?.target : null
  }, doc)
  expect(target).toMatchObject({ kind: 'page', page: 2 })

  // Selected text on page 1 becomes the title; it goes after the selected bookmark (My place).
  await win.getByTestId('page-input').fill('1')
  await win.getByTestId('page-input').press('Enter')
  const at = async (char: number, edge: 'start' | 'end') => {
    // Until the jump to page 1 has stopped scrolling: the same point twice running.
    let last = ''
    await expect
      .poll(async () => {
        const p = await win.evaluate(
          ({ id, char, edge }) => window.__papertidyTest?.charPoint(id, 0, 0, char, edge) ?? null,
          { id: doc, char, edge }
        )
        const now = JSON.stringify(p)
        const still = p !== null && now === last
        last = now
        return still
      })
      .toBe(true)
    const p = await win.evaluate(
      ({ id, char, edge }) => window.__papertidyTest?.charPoint(id, 0, 0, char, edge),
      { id: doc, char, edge }
    )
    if (!p) throw new Error('no point')
    return p
  }
  const from = await at(0, 'start')
  const to = await at(5, 'end')
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move(to.x, to.y, { steps: 5 })
  await win.mouse.up()
  // (The menu item: Ctrl+B is its accelerator, which synthetic keys don't reach.)
  await menu('doc-add-bookmark')
  await expect
    .poll(outline)
    .toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web', 'My place', 'Styled'])
  await expect(row('5')).toHaveAttribute('data-path', '5')
  await expect(win.locator('[data-testid="bookmark-row"][data-path="5"]').locator('..')).toHaveAttribute(
    'aria-selected',
    'true'
  )

  await win.keyboard.press('Control+Z')
  await expect.poll(outline).toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web', 'My place'])
  // The step before is the first bookmark's rename.
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)).toBe('Rename Bookmark')
})

test('rename by double click; drag to nest and reorder; Alt+Shift+arrows; Delete; a click still navigates', async () => {
  await open('outlineStyled')
  // (Not "Web": a click on a web bookmark asks before opening the site.)
  await win.getByTestId('outline-item').filter({ hasText: 'Intro' }).dblclick()
  await win.getByTestId('bookmark-rename').fill('Intro')
  await win.getByTestId('bookmark-rename').press('Escape')
  await win.getByTestId('outline-item').filter({ hasText: 'Web' }).click({ button: 'right' })
  await win.getByTestId('bookmark-menu-rename').click()
  await win.getByTestId('bookmark-rename').fill('Website')
  await win.getByTestId('bookmark-rename').press('Enter')
  await expect.poll(outline).toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Website'])

  // Drag "Intro" onto the middle of "Next page": it goes inside.
  await row('0').dragTo(row('2'))
  await expect.poll(outline).toEqual([['Chapter A', ['A.1', 'A.2']], ['Next page', ['Intro']], 'Website'])
  // Drag "Website" onto the top edge of "Chapter A": before it.
  const box = await row('0').boundingBox()
  await row('2').dragTo(row('0'), { targetPosition: { x: 20, y: 2 } })
  await expect.poll(outline).toEqual(['Website', ['Chapter A', ['A.1', 'A.2']], ['Next page', ['Intro']]])
  expect(box).not.toBeNull()

  // Keyboard: select Chapter A, move it down, indent it into Next page, and back out.
  await win.getByTestId('outline-item').filter({ hasText: 'Chapter A' }).click()
  await win.keyboard.press('Alt+Shift+ArrowDown')
  await expect.poll(outline).toEqual(['Website', ['Next page', ['Intro']], ['Chapter A', ['A.1', 'A.2']]])
  await win.keyboard.press('Alt+Shift+ArrowRight')
  await expect.poll(outline).toEqual(['Website', ['Next page', ['Intro', ['Chapter A', ['A.1', 'A.2']]]]])
  await win.keyboard.press('Alt+Shift+ArrowLeft')
  await expect.poll(outline).toEqual(['Website', ['Next page', ['Intro']], ['Chapter A', ['A.1', 'A.2']]])

  // Delete removes it with its children; Ctrl+Z brings it back.
  await win.keyboard.press('Delete')
  await expect.poll(outline).toEqual(['Website', ['Next page', ['Intro']]])
  await win.keyboard.press('Control+Z')
  await expect.poll(outline).toEqual(['Website', ['Next page', ['Intro']], ['Chapter A', ['A.1', 'A.2']]])

  // The context menu renames too.
  await win.getByTestId('outline-item').filter({ hasText: 'Chapter A' }).click({ button: 'right' })
  await win.getByTestId('bookmark-menu-rename').click()
  await win.getByTestId('bookmark-rename').fill('Chapter One')
  await win.getByTestId('bookmark-rename').press('Enter')
  await expect.poll(outline).toEqual(['Website', ['Next page', ['Intro']], ['Chapter One', ['A.1', 'A.2']]])

  // A click still takes you there.
  // (Moving into a parent opened it; expand it only if it isn't.)
  const expand = win.getByRole('button', { name: 'Expand Chapter One' })
  if ((await expand.count()) > 0) await expand.click()
  await win.getByTestId('outline-item').filter({ hasText: 'A.2' }).click()
  await expect(win.getByTestId('page-input')).toHaveValue('4')
})

test('Bookmarks from Headings: nested by level, replacing or added after; one undo step', async () => {
  await open('exportStructure')
  await menu('doc-bookmarks-headings')
  const dlg = win.getByTestId('headings-dialog')
  // No bookmarks yet: nothing to replace, so no choice.
  await expect(dlg.getByTestId('headings-mode-replace')).toHaveCount(0)
  await dlg.getByTestId('headings-go').click()
  await expect.poll(outline).toEqual([['Introduction', ['Details']], 'Two columns'])
  await expect(win.getByTestId('outline-item').filter({ hasText: 'Details' })).toBeVisible()

  // Again from the panel: only level 1, page 2, added after.
  await win.getByTestId('bookmark-headings').click()
  await dlg.getByTestId('headings-mode-append').check()
  await dlg.getByTestId('headings-from').fill('2')
  await dlg.getByTestId('headings-depth').selectOption('1')
  await dlg.getByTestId('headings-go').click()
  await expect.poll(outline).toEqual([['Introduction', ['Details']], 'Two columns', 'Two columns'])
  await win.keyboard.press('Control+Z')
  await expect.poll(outline).toEqual([['Introduction', ['Details']], 'Two columns'])

  // A bad range is refused before anything runs.
  await menu('doc-bookmarks-headings')
  await dlg.getByTestId('headings-to').fill('9')
  await expect(dlg.getByTestId('headings-go')).toBeDisabled()
})
