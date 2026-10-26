import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Recognize Text (OCR), M11: the dialog, the run with progress and Cancel,
// undo, and what OCR gives: search finds the words and copy returns them.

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
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

const hits = (needle: string, from = 0, to = 1): Promise<number> =>
  win.evaluate(
    async ([id, n, a, b]) => {
      const r = await window.__folioTest?.search(id, n, a, b)
      return r?.ok ? r.value.length : -1
    },
    [doc, needle, from, to] as const
  )

test('acceptance: a scanned document becomes searchable from the no-text hint; copy returns the recognized text; undo puts it back', async () => {
  await open('scanned')
  const requests: string[] = []
  win.on('request', (r) => requests.push(r.url()))
  await expect(win.getByTestId('no-text-hint').first()).toBeVisible()
  await win.getByTestId('no-text-ocr').first().click()
  await expect(win.getByTestId('ocr-dialog')).toBeVisible()
  await expect(win.getByTestId('ocr-pages-withoutText')).toBeChecked()
  await expect(win.getByTestId('ocr-lang-eng')).toBeChecked()
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('Text recognized on 2 pages.')).toBeVisible({ timeout: 60_000 })
  await expect(win.getByTestId('no-text-hint')).toHaveCount(0)
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).dirty, doc)).toBe(true)

  // Searchable: each page's words are found on that page.
  expect(await hits('Scanned page one', 0, 1)).toBe(1)
  expect(await hits('Scanned page two', 1, 2)).toBe(1)
  // Find selects the hit; copying gives the recognized words.
  await menu('edit-find')
  await win.getByTestId('find-input').fill('Scanned page one')
  await expect(win.getByTestId('find-count')).toHaveText('1 of 1')
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+C')
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('Scanned page one')
  await win.getByTestId('find-input').press('Escape')

  // Only Folio's own files were loaded (rule 7).
  expect(requests.filter((u) => !/^(folio|blob|data):/.test(u))).toEqual([])

  // Undo: the scan has no text again.
  await win.evaluate((id) => window.__folioTest?.undo(id), doc)
  await expect.poll(() => hits('Scanned page one')).toBe(0)
  await expect(win.getByTestId('no-text-hint').first()).toBeVisible()
})

test('Cancel stops recognition and changes nothing', async () => {
  await open('scanned')
  await menu('doc-ocr')
  await win.getByTestId('ocr-pages-all').check()
  await win.getByTestId('ocr-go').click()
  await win.getByRole('button', { name: 'Cancel' }).click({ timeout: 30_000 })
  await expect(win.getByText('Recognize Text cancelled. Nothing was changed.')).toBeVisible()
  expect(await hits('Scanned page one')).toBe(0)
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).dirty, doc)).toBe(false)
  await expect(win.getByTestId('no-text-hint').first()).toBeVisible()
})

test('pages that have text are left alone unless Force redo, which replaces another program’s invisible layer', async () => {
  await open('scanWithLayer')
  expect(await hits('OLD LAYER TEXT')).toBe(1)
  await menu('doc-ocr')
  await win.getByTestId('ocr-pages-all').check()
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('The page already has text. Choose Force redo')).toBeVisible()
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).dirty, doc)).toBe(false)

  await menu('doc-ocr')
  await win.getByTestId('ocr-pages-all').check()
  await win.getByTestId('ocr-force').check()
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('Text recognized on 1 page.')).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => hits('OLD LAYER TEXT')).toBe(0)
  expect(await hits('Quarterly report for the north region')).toBe(1)
})

test('an upside-down scan is turned and recognized; page ranges are checked', async () => {
  await open('scanUpsideDown')
  await menu('doc-ocr')
  await win.getByTestId('ocr-range').fill('2')
  await expect(win.getByTestId('ocr-problem')).toContainText('There is no page 2')
  await expect(win.getByTestId('ocr-go')).toBeDisabled()
  await win.getByTestId('ocr-range').fill('1')
  await win.getByTestId('ocr-lang-eng').uncheck()
  await expect(win.getByTestId('ocr-problem')).toHaveText('Choose at least one language.')
  await win.getByTestId('ocr-lang-eng').check()
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('Text recognized on 1 page.')).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => hits('Revenue grew by twelve percent this year')).toBe(1)
})
