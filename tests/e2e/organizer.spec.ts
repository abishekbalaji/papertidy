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
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

async function openOrganizer(): Promise<void> {
  await menu('doc-organize')
  await expect(win.getByTestId('organizer')).toBeVisible()
  await expect(cell(0).locator('canvas')).toHaveAttribute('data-drawn', 'true')
}

const cell = (page: number) => win.locator(`[data-testid="organizer-page"][data-page="${page}"]`)
const status = () => win.getByTestId('organizer-status')

/** The fixture's page numbers in document order ("Organizer page N" → N; blank → 0). */
const order = () =>
  win.evaluate(async (id) => {
    const t = window.__papertidyTest
    const sizes = await t?.pageSizes(id)
    const n = sizes?.ok ? sizes.value.length : 0
    const out: number[] = Array<number>(n).fill(0)
    for (let k = 1; k <= 6; k++) {
      const r = await t?.search(id, `Organizer page ${k}`, 0, n)
      if (r?.ok) for (const hit of r.value) out[hit.page] = k
    }
    return out
  }, doc)

const undoLabel = () => win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)

async function dragPage(from: number, toBefore: number): Promise<void> {
  const a = await cell(from).boundingBox()
  const b = await cell(toBefore).boundingBox()
  if (!a || !b) throw new Error('cells not visible')
  await win.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await win.mouse.down()
  await win.mouse.move(a.x + a.width / 2 + 20, a.y + a.height / 2, { steps: 4 })
  // Just inside the left edge of the target cell: before it.
  await win.mouse.move(b.x + 6, b.y + b.height / 2, { steps: 8 })
  await expect(win.getByTestId('organizer-drop-marker')).toBeVisible()
  await win.mouse.up()
}

test('opens from the Document menu; click, Ctrl+click and Shift+click select', async () => {
  await open('organizer')
  await openOrganizer()
  await expect(win.getByTestId('organizer-page')).toHaveCount(6)
  await expect(status()).toHaveText('1 of 6 selected')
  await cell(1).click()
  await cell(3).click({ modifiers: ['Shift'] })
  await expect(status()).toHaveText('3 of 6 selected')
  await cell(2).click({ modifiers: ['Control'] })
  await expect(status()).toHaveText('2 of 6 selected')
  await expect(cell(2)).toHaveAttribute('aria-selected', 'false')
  await win.keyboard.press('Control+A')
  await expect(status()).toHaveText('6 of 6 selected')
  await win.keyboard.press('Escape')
  await expect(status()).toHaveText('6 pages')
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('organizer')).toBeHidden()
  await expect(win.getByTestId('viewer-scroll')).toBeVisible()
})

test('drag pages to a new place; one undo step puts them back', async () => {
  await open('organizer')
  await openOrganizer()
  await cell(4).click()
  await cell(5).click({ modifiers: ['Shift'] })
  await dragPage(4, 1)
  await expect.poll(order).toEqual([1, 5, 6, 2, 3, 4])
  expect(await undoLabel()).toBe('Move Pages')
  // The selection follows the moved pages.
  await expect(cell(1)).toHaveAttribute('aria-selected', 'true')
  await expect(cell(2)).toHaveAttribute('aria-selected', 'true')
  await win.keyboard.press('Control+Z')
  await expect.poll(order).toEqual([1, 2, 3, 4, 5, 6])
  await expect(cell(4)).toHaveAttribute('aria-selected', 'true')
})

test('keys and toolbar: delete, duplicate, rotate; each undoable', async () => {
  await open('organizer')
  await openOrganizer()
  await cell(2).click()
  await win.keyboard.press('Delete')
  await expect.poll(order).toEqual([1, 2, 4, 5, 6])
  expect(await undoLabel()).toBe('Delete Page')
  await expect(win.getByTestId('organizer-page')).toHaveCount(5)
  await win.keyboard.press('Control+D')
  await expect.poll(order).toEqual([1, 2, 4, 4, 5, 6])
  expect(await undoLabel()).toBe('Duplicate Page')
  await expect(cell(3)).toHaveAttribute('aria-selected', 'true')
  await win.getByRole('button', { name: 'Rotate right' }).click()
  const sizes = () =>
    win.evaluate(async (id) => {
      const r = await window.__papertidyTest?.pageSizes(id)
      return r?.ok ? r.value.map((s) => s.width > s.height) : []
    }, doc)
  await expect.poll(sizes).toEqual([false, false, false, true, false, false])
  // Deleting every page is refused.
  await win.keyboard.press('Control+A')
  await expect(win.getByRole('button', { name: 'Delete pages (Delete)' })).toBeDisabled()
  for (let i = 0; i < 3; i++) await win.keyboard.press('Control+Z')
  await expect.poll(order).toEqual([1, 2, 3, 4, 5, 6])
})

test('arrow keys move the focus, Shift extends, Enter opens the page in the viewer', async () => {
  await open('organizer')
  await openOrganizer()
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('Shift+ArrowRight')
  await expect(status()).toHaveText('2 of 6 selected')
  await win.keyboard.press('End')
  await expect(cell(5)).toHaveAttribute('aria-selected', 'true')
  await win.keyboard.press('Enter')
  await expect(win.getByTestId('organizer')).toBeHidden()
  await expect(win.getByTestId('page-indicator')).toHaveText('6 / 6')
})

test('Insert Blank Pages and Move Pages dialogs', async () => {
  await open('organizer')
  await openOrganizer()
  await cell(1).click()
  await win.getByRole('button', { name: 'Insert blank pages…' }).click()
  const dlg = win.getByTestId('insert-blank-dialog')
  await dlg.getByTestId('blank-size').selectOption('A4')
  await dlg.getByTestId('blank-count').fill('2')
  await dlg.getByRole('button', { name: 'Insert' }).click()
  await expect.poll(order).toEqual([1, 2, 0, 0, 3, 4, 5, 6])
  expect(await undoLabel()).toBe('Insert Blank Pages')
  await expect(status()).toHaveText('2 of 8 selected')
  const w = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageSizes(id)
    return r?.ok ? Math.round(r.value[2]?.width ?? 0) : 0
  }, doc)
  expect(w).toBe(595)

  // Move the two blank pages to the end.
  await menu('doc-move-pages')
  const mv = win.getByTestId('move-pages-dialog')
  await mv.getByText('To the end').click()
  await mv.getByRole('button', { name: 'Move' }).click()
  await expect.poll(order).toEqual([1, 2, 3, 4, 5, 6, 0, 0])
})

test('Document menu items work on the current page in the viewer too', async () => {
  await open('organizer')
  await win.getByTestId('page-input').fill('1') // page 3 is labelled "1" (the fixture's labels: i, ii, 1, 2…)
  await win.getByTestId('page-input').press('Enter')
  await expect(win.getByTestId('page-indicator')).toHaveText('3 / 6')
  await menu('doc-delete-pages')
  await expect.poll(order).toEqual([1, 2, 4, 5, 6])
  await menu('doc-duplicate-pages')
  await expect.poll(order).toEqual([1, 2, 4, 4, 5, 6])
})

test('500 pages: moving the last page to the front shows at once, from renders already made', async () => {
  await open('pages500')
  await openOrganizer()
  await win.getByTestId('organizer-grid').press('End')
  await expect(cell(499)).toHaveAttribute('aria-selected', 'true')
  await expect(cell(499).locator('canvas')).toHaveAttribute('data-drawn', 'true')
  const ms = await win.evaluate(async (id) => {
    const t0 = performance.now()
    await window.__papertidyTest?.run(id, { kind: 'movePages', pages: [499], to: 0 })
    return performance.now() - t0
  }, doc)
  expect(ms).toBeLessThan(200)
  // Page 500 is now first; its thumbnail is drawn from the cache right away.
  await win.getByTestId('organizer-grid').press('Home')
  await expect(cell(0).locator('canvas')).toHaveAttribute('data-drawn', 'true', { timeout: 300 })
  const first = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.search(id, 'Page 500 of 500', 0, 1)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(first).toBe(1)
})
