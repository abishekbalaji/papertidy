import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Compare (M15): the dialog, the side-by-side view and its change list, and
// comparing with the saved version. The engine side is tests/engine/compare.test.ts.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function start(file: string): Promise<string> {
  app = await launchApp({ args: [fixture(file).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  return (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

async function openDialogAnswers(path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [p] })
  }, path)
}

test('compare a file with the open document: summary, highlights on both sides, one scroll, change list, Esc', async () => {
  await start('compareNew')
  await menu('doc-compare')
  const dlg = win.getByTestId('compare-dialog')
  await expect(dlg.getByTestId('compare-new-pick')).toHaveValue(/.+/)
  await openDialogAnswers(fixture('compareOld').path)
  await dlg.getByTestId('compare-old-pick').selectOption('choose')
  await expect(dlg.getByTestId('compare-old-pick')).toHaveValue('file')
  await dlg.getByTestId('compare-go').click()

  const view = win.getByTestId('compare-view')
  await expect(view).toBeVisible({ timeout: 30_000 })
  await expect(view.getByTestId('compare-old-name')).toHaveText('compare-old.pdf')
  await expect(view.getByTestId('compare-new-name')).toHaveText('compare-new.pdf')
  await expect(view.getByTestId('compare-summary-text')).toHaveText('1 replaced · 2 inserted · 1 deleted')
  await expect(view.getByTestId('compare-summary-pages')).toHaveText(
    'Pages: 1 inserted · 1 deleted · 1 moved'
  )
  // Rows: the moved glossary first, then the pairs; the deleted page sits opposite a placeholder.
  await expect(view.locator('[data-testid="compare-row"][data-row="0"]')).toHaveAttribute(
    'data-kind',
    'moved'
  )
  const changes = view.getByTestId('compare-change')
  await expect(changes).toHaveCount(7)
  await expect(changes.nth(0)).toHaveText('Old page 6 moved to page 1')

  // Highlights: the replacement on both sides, the insertion's caret on the old side.
  const row1 = view.locator('[data-testid="compare-row"][data-row="1"]')
  await expect(row1.locator('[data-testid="compare-page-old"] [data-kind="replace"]')).toHaveCount(1)
  await expect(row1.locator('[data-testid="compare-page-new"] [data-kind="replace"]')).toHaveCount(1)
  await expect(row1.locator('[data-testid="compare-page-old"] [data-caret][data-kind="insert"]')).toHaveCount(
    1
  )
  await expect(row1.locator('[data-testid="compare-page-new"] [data-caret][data-kind="delete"]')).toHaveCount(
    1
  )
  // Both pages drawn.
  await expect(row1.locator('canvas[data-drawn="true"]')).toHaveCount(2)

  // The change list scrolls to a change and marks it; Next and Previous step through.
  await view.getByText('Inserted “An extra line was added here at the top.”').click()
  await expect(view.getByTestId('compare-position')).toHaveText(/^\d+ of 7$/)
  const current = view.locator('[data-testid="compare-mark"][data-current]').first()
  await expect(current).toBeInViewport()
  const pos = await view.getByTestId('compare-position').textContent()
  await win.keyboard.press('n')
  await expect(view.getByTestId('compare-position')).not.toHaveText(pos ?? '')
  await view.getByTestId('compare-prev').click()
  await expect(view.getByTestId('compare-position')).toHaveText(pos ?? '')

  // One scroller: a row's old and new pages always sit level.
  const scroller = view.getByTestId('compare-scroller')
  await scroller.evaluate((el) => {
    el.scrollTop = 2500
  })
  const row = view.locator('[data-testid="compare-row"][data-kind="pair"]').last()
  await row.scrollIntoViewIfNeeded()
  const a = await row.getByTestId('compare-page-old').boundingBox()
  const b = await row.getByTestId('compare-page-new').boundingBox()
  expect(a?.y).toBe(b?.y)

  // A deleted page: its row shows the old page and a placeholder.
  const deleted = view.locator('[data-testid="compare-row"][data-kind="deleted"]')
  await expect(deleted.getByTestId('compare-placeholder')).toHaveText('Deleted from the new version')

  // Esc leaves the comparison; the document is still open and unchanged.
  await win.keyboard.press('Escape')
  await expect(view).toHaveCount(0)
  await expect(win.getByRole('tab', { name: /compare-new\.pdf/ })).toBeVisible()
  const stats = await win.evaluate(() => window.__papertidyTest?.stats())
  expect(stats?.docsPerWorker.reduce((x, y) => x + y, 0)).toBe(1)
})

test('compare with the saved version shows an unsaved edit; a clean document has nothing to compare', async () => {
  const doc = await start('simple')
  await menu('doc-compare-saved')
  await expect(win.getByText('Nothing to compare')).toBeVisible()
  await win.evaluate(
    (id) =>
      window.__papertidyTest?.run(id, {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              type: 'Square',
              rect: [100, 100, 220, 180],
              borderWidth: 3,
              interiorColor: [],
              color: [1, 0, 0],
              opacity: 1,
              author: 'Test'
            }
          }
        ]
      }),
    doc
  )
  await menu('doc-compare-saved')
  const view = win.getByTestId('compare-view')
  await expect(view).toBeVisible({ timeout: 30_000 })
  await expect(view.getByTestId('compare-new-name')).toHaveText('simple.pdf (now)')
  // No text changed: the annotation shows in the visual view only.
  await expect(view.getByTestId('compare-summary-text')).toHaveText('0 replaced · 0 inserted · 0 deleted')
  await view.getByTestId('compare-mode-visual').click()
  await expect(view.getByTestId('compare-summary-visual')).toHaveText('1 page looks different')
  await expect(view.getByTestId('compare-visual').first()).toHaveAttribute('data-regions', '1')
  await view.getByTestId('compare-close').click()
  await expect(view).toHaveCount(0)
})

test('visual view: changed areas boxed; the sensitivity slider brings in a faint change', async () => {
  await start('compareNew')
  await menu('doc-compare')
  const dlg = win.getByTestId('compare-dialog')
  await openDialogAnswers(fixture('compareOld').path)
  await dlg.getByTestId('compare-old-pick').selectOption('choose')
  await expect(dlg.getByTestId('compare-old-pick')).toHaveValue('file')
  await dlg.getByTestId('compare-go').click()
  const view = win.getByTestId('compare-view')
  await expect(view).toBeVisible({ timeout: 30_000 })

  await view.getByTestId('compare-mode-visual').click()
  await expect(view.getByTestId('compare-summary-visual')).toHaveText('4 pages look different')
  await expect(
    view.getByTestId('compare-change').filter({ hasText: 'Page 8: size 612 × 792 pt to 595 × 842 pt' })
  ).toHaveCount(1)
  await view.getByText('Page 6: 1 area looks different').click()
  const figure = view.locator('[data-testid="compare-row"]').filter({ hasText: 'New page 6' })
  const overlay = figure.locator('[data-testid="compare-page-new"] [data-testid="compare-visual"]')
  await expect(overlay).toHaveAttribute('data-regions', '1')
  // Text mode marks are gone in the visual view.
  await expect(view.getByTestId('compare-mark')).toHaveCount(0)

  await view.getByTestId('compare-sensitivity').fill('100')
  await expect(overlay).toHaveAttribute('data-regions', '2')
  await expect(view.getByText('Page 6: 2 areas look different')).toBeVisible()
  await view.getByTestId('compare-sensitivity').fill('0')
  await expect(overlay).toHaveAttribute('data-regions', '1')
  // Back to text: its summary and list return.
  await view.getByTestId('compare-mode-text').click()
  await expect(view.getByTestId('compare-summary-text')).toHaveText('1 replaced · 2 inserted · 1 deleted')
  await expect(view.getByTestId('compare-change')).toHaveCount(7)
})

test('Export Annotated PDF: a new unsaved tab with a summary page and the changes as annotations', async () => {
  await start('compareNew')
  await menu('doc-compare')
  const dlg = win.getByTestId('compare-dialog')
  await openDialogAnswers(fixture('compareOld').path)
  await dlg.getByTestId('compare-old-pick').selectOption('choose')
  await expect(dlg.getByTestId('compare-old-pick')).toHaveValue('file')
  await dlg.getByTestId('compare-go').click()
  const view = win.getByTestId('compare-view')
  await expect(view).toBeVisible({ timeout: 30_000 })
  await view.getByTestId('compare-export').click()
  await expect(view).toHaveCount(0, { timeout: 30_000 })
  const tab = win.getByRole('tab', { name: /compare-new-comparison\.pdf/ })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  // The new tab's own id: it becomes active (and unsaved) a moment after it appears.
  const doc = (await tab.getAttribute('data-doc-id')) ?? ''
  await expect.poll(() => win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(true)
  const sizes = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageSizes(id)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(sizes).toBe(9)
  const found = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.search(id, 'Replaced “seven” with “eight”', 0, 1)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(found).toBe(1)
  const annots = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 2)
    return r?.ok ? r.value.map((a) => a.type) : []
  }, doc)
  expect(annots).toEqual(['Highlight', 'Highlight', 'Caret'])
})

test('a password-protected file: locked until its password is given, then compared', async () => {
  await start('simple')
  await menu('doc-compare')
  const dlg = win.getByTestId('compare-dialog')
  await openDialogAnswers(fixture('userPassword').path)
  await dlg.getByTestId('compare-old-pick').selectOption('choose')
  const password = dlg.getByTestId('compare-old-password')
  await expect(password).toBeVisible()
  await expect(dlg.getByTestId('compare-go')).toBeDisabled()
  await password.fill('wrong')
  await password.press('Enter')
  await expect(dlg.getByText('That password is not correct.')).toBeVisible()
  await password.fill(fixture('userPassword').userPassword ?? '')
  await password.press('Enter')
  await expect(password).toHaveCount(0)
  await dlg.getByTestId('compare-go').click()
  const view = win.getByTestId('compare-view')
  await expect(view).toBeVisible({ timeout: 30_000 })
  await expect(view.getByTestId('compare-old-name')).toHaveText('encrypted-user.pdf')
  await expect(
    view.locator('[data-testid="compare-page-old"] canvas[data-drawn="true"]').first()
  ).toBeVisible()
})
