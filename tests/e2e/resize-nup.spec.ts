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
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

/** The active document's page sizes in whole points. */
const sizes = () =>
  win.evaluate(async () => {
    const id = window.__papertidyTest?.activeDoc() ?? ''
    const r = await window.__papertidyTest?.pageSizes(id)
    return r?.ok ? r.value.map((s) => [Math.round(s.width), Math.round(s.height)]) : []
  })

const undoLabel = () =>
  win.evaluate(() => window.__papertidyTest?.edit(window.__papertidyTest.activeDoc() ?? '').undoLabel)

test('resize every page to A4, keeping each page’s orientation; one undo step', async () => {
  await open('mixedSizes')
  const before = await sizes()
  await menu('doc-resize')
  const dlg = win.getByTestId('resize-dialog')
  await dlg.getByTestId('resize-paper').selectOption('A4')
  await dlg.getByTestId('page-scope').selectOption('all')
  await dlg.getByRole('button', { name: 'Resize' }).click()
  await expect.poll(sizes).toEqual(before.map(([w = 0, h = 0]) => (w > h ? [842, 595] : [595, 842])))
  expect(await undoLabel()).toBe('Resize Pages')
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect.poll(sizes).toEqual(before)
})

test('resize the selected pages in the organizer to landscape Letter', async () => {
  await open('organizer')
  await menu('doc-organize')
  const cell = (p: number) => win.locator(`[data-testid="organizer-page"][data-page="${p}"]`)
  await cell(1).click()
  await cell(2).click({ modifiers: ['Shift'] })
  await win.getByRole('button', { name: 'Resize pages…' }).click()
  const dlg = win.getByTestId('resize-dialog')
  await expect(dlg.getByTestId('page-scope')).toHaveText(/The 2 selected pages/)
  await dlg.getByTestId('resize-paper').selectOption('Letter')
  await dlg.getByTestId('resize-fit').selectOption('landscape')
  await dlg.getByRole('button', { name: 'Resize' }).click()
  await expect.poll(sizes).toEqual([
    [612, 792],
    [792, 612],
    [792, 612],
    [612, 792],
    [612, 792],
    [612, 792]
  ])
})

test('2 and 4 pages per sheet make new documents', async () => {
  await open('organizer')
  await menu('doc-nup')
  let dlg = win.getByTestId('nup-dialog')
  await dlg.getByRole('button', { name: 'Make Sheets' }).click()
  await expect(win.getByTestId('tab')).toHaveCount(2)
  await expect(win.getByTestId('tab').nth(1)).toHaveText(/organizer \(2-up\)\.pdf/)
  await expect.poll(sizes).toEqual([
    [792, 612],
    [792, 612],
    [792, 612]
  ])
  // Back to the original, then 4-up on portrait A4.
  await win.getByTestId('tab').nth(0).click()
  await menu('doc-nup')
  dlg = win.getByTestId('nup-dialog')
  await dlg.getByTestId('nup-4').check()
  await dlg.getByTestId('nup-paper').selectOption('A4')
  await dlg.getByRole('combobox', { name: 'Orientation' }).selectOption('portrait')
  await dlg.getByRole('button', { name: 'Make Sheets' }).click()
  await expect(win.getByTestId('tab')).toHaveCount(3)
  await expect.poll(sizes).toEqual([
    [595, 842],
    [595, 842]
  ])
})
