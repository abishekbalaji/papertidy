import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const input = () => win.getByTestId('page-input')
async function go(text: string): Promise<void> {
  await input().fill(text)
  await input().press('Enter')
}

test('the page box shows labels and goes to a page by label or number', async () => {
  await open('organizer')
  await expect(input()).toHaveValue('i')
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
  await go('ii')
  await expect(win.getByTestId('page-indicator')).toHaveText('2 / 6')
  await expect(input()).toHaveValue('ii')
  // "3" is a label (the fifth page) before it is a page number.
  await go('3')
  await expect(win.getByTestId('page-indicator')).toHaveText('5 / 6')
  // "6" is no page's label: page 6.
  await go('6')
  await expect(win.getByTestId('page-indicator')).toHaveText('6 / 6')
  await expect(input()).toHaveValue('4')
  // The thumbnails show the labels too.
  await expect(win.locator('[data-testid="thumbnail"][data-page="5"]')).toContainText('4')
})

test('edit page labels in ranges; one undo step', async () => {
  await open('organizer')
  await menu('doc-page-labels')
  const dlg = win.getByTestId('labels-dialog')
  const rows = dlg.getByTestId('label-range')
  await expect(rows).toHaveCount(2)
  await expect(dlg.getByTestId('labels-preview')).toHaveText('i, ii, 1, 2, 3, 4')
  await rows.nth(1).getByRole('textbox', { name: 'Prefix' }).fill('A-')
  await dlg.getByRole('button', { name: 'Add Range' }).click()
  await rows.nth(2).getByRole('textbox', { name: 'From page' }).fill('6')
  await rows.nth(2).getByRole('combobox', { name: 'Style' }).selectOption('none')
  await rows.nth(2).getByRole('textbox', { name: 'Prefix' }).fill('Back')
  await expect(dlg.getByTestId('labels-preview')).toHaveText('i, ii, A-1, A-2, A-3, Back')
  await rows.nth(2).getByRole('textbox', { name: 'From page' }).fill('3')
  await expect(dlg).toContainText('Two ranges start on the same page.')
  await rows.nth(2).getByRole('textbox', { name: 'From page' }).fill('6')
  await dlg.getByRole('button', { name: 'Save Labels' }).click()
  await go('A-2')
  await expect(win.getByTestId('page-indicator')).toHaveText('4 / 6')
  expect(
    await win.evaluate(() => window.__folioTest?.edit(window.__folioTest.activeDoc() ?? '').undoLabel)
  ).toBe('Edit Page Labels')
  // The organizer shows label and number.
  await menu('doc-organize')
  await expect(win.locator('[data-testid="organizer-page"][data-page="2"]')).toContainText('A-1 (3)')
  await win.getByTestId('organizer-grid').press('Control+Z')
  await expect(win.locator('[data-testid="organizer-page"][data-page="2"]')).toContainText('1 (3)')
})

test('a document without labels keeps plain page numbers; labels can be added', async () => {
  await open('simple')
  await expect(input()).toHaveValue('1')
  await expect(input()).toHaveAttribute('inputmode', 'numeric')
  await menu('doc-page-labels')
  const dlg = win.getByTestId('labels-dialog')
  await dlg.getByRole('combobox', { name: 'Style' }).selectOption('R')
  await dlg.getByRole('button', { name: 'Save Labels' }).click()
  await expect(input()).toHaveValue('I')
  await go('II')
  await expect(win.getByTestId('page-indicator')).toHaveText('2 / 2')
})
