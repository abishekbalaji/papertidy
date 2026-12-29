import { copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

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
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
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
      const r = await window.__papertidyTest?.search(id, n, a, b)
      return r?.ok ? r.value.length : -1
    },
    [doc, needle, from, to] as const
  )

test(
  'acceptance: a scanned document becomes searchable from the no-text hint; copy returns the recognized text; undo puts it back',
  { tag: '@smoke' },
  async () => {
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
    expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(true)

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

    // Only PaperTidy's own files were loaded (rule 7).
    expect(requests.filter((u) => !/^(papertidy|blob|data):/.test(u))).toEqual([])

    // Undo: the scan has no text again.
    await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
    await expect.poll(() => hits('Scanned page one')).toBe(0)
    await expect(win.getByTestId('no-text-hint').first()).toBeVisible()
  }
)

test('Cancel stops recognition and changes nothing', async () => {
  await open('scanned')
  await menu('doc-ocr')
  await win.getByTestId('ocr-pages-all').check()
  // Each page waits 10 s first, so the run is surely still going when Cancel is pressed.
  await win.evaluate(() => window.__papertidyTest?.setOcrPageDelay(10_000))
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('Recognize Text: page 1 of 2…')).toBeVisible({ timeout: 30_000 })
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(win.getByText('Recognize Text cancelled. Nothing was changed.')).toBeVisible()
  expect(await hits('Scanned page one')).toBe(0)
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(false)
  await expect(win.getByTestId('no-text-hint').first()).toBeVisible()
})

test('pages that have text are left alone unless Force redo, which replaces another program’s invisible layer', async () => {
  await open('scanWithLayer')
  expect(await hits('OLD LAYER TEXT')).toBe(1)
  await menu('doc-ocr')
  await win.getByTestId('ocr-pages-all').check()
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('The page already has text. Choose Force redo')).toBeVisible()
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(false)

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

/** The scanned fixture with a blank third page (nothing to recognize there). */
async function scanWithBlankPage(): Promise<number[]> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = mupdf.PDFDocument.openDocument(fixture('scanned').bytes(), 'application/pdf') as InstanceType<
    typeof mupdf.PDFDocument
  >
  d.insertPage(-1, d.addPage([0, 0, 612, 792], 0, d.newDictionary(), ''))
  return Array.from(d.saveToBuffer('compress').asUint8Array())
}

test('the confidence report opens when a page needs a look, flags it, and goes to it', async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  const bytes = await scanWithBlankPage()
  doc = await win.evaluate(
    (b) => window.__papertidyTest?.openNew('scan.pdf', new Uint8Array(b).buffer) ?? Promise.resolve(''),
    bytes
  )
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 3')
  await menu('doc-ocr')
  await win.getByTestId('ocr-go').click()
  const report = win.getByTestId('ocr-report')
  await expect(report).toBeVisible({ timeout: 60_000 })
  await expect(report).toContainText('3 pages recognized')
  await expect(win.getByTestId('ocr-report-low')).toContainText('One page may have recognition mistakes')
  const rows = win.getByTestId('ocr-report-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toHaveAttribute('data-low', 'false')
  await expect(rows.nth(1)).toHaveAttribute('data-low', 'false')
  await expect(rows.nth(2)).toHaveAttribute('data-low', 'true')
  await expect(rows.nth(2)).toContainText('No text found')
  await win.getByTestId('ocr-report-go-2').click()
  await expect(report).toBeHidden()
  await expect(win.getByTestId('page-indicator')).toHaveText('3 / 3')
  expect(await hits('Scanned page two', 1, 2)).toBe(1)
})

test('Preferences: add a language from a .traineddata file, make it the default, recognize with it; bad files are refused', async () => {
  const dir = makeTempDir('papertidy-e2e-ocr-lang-')
  // The English model under another name, so it counts as an added language.
  const good = join(dir, 'engx.traineddata.gz')
  copyFileSync(
    join(__dirname, '../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
    good
  )
  const bad = join(dir, 'junk.traineddata')
  writeFileSync(bad, 'not a model')
  await open('scanned')
  const pick = (path: string) =>
    app.evaluate(({ dialog }, p) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [p] })
    }, path)

  await menu('edit-preferences')
  await expect(win.getByTestId('pref-ocr')).toBeVisible()
  await pick(bad)
  await win.getByTestId('pref-ocr-add').click()
  await expect(win.getByTestId('pref-ocr-problem')).toHaveText('That file isn’t a Tesseract language file.')
  await pick(good)
  await win.getByTestId('pref-ocr-add').click()
  await expect(win.getByTestId('pref-ocr-imported')).toContainText('engx')
  await win.getByTestId('pref-ocr-lang-engx').check()
  await win.getByTestId('pref-ocr-lang-eng').uncheck()
  await win.getByTestId('pref-save').click()
  await expect(win.getByTestId('preferences-dialog')).toBeHidden()

  const requests: string[] = []
  win.on('request', (r) => requests.push(r.url()))
  await menu('doc-ocr')
  await expect(win.getByTestId('ocr-lang-engx')).toBeChecked()
  await expect(win.getByTestId('ocr-lang-eng')).not.toBeChecked()
  await win.getByTestId('ocr-go').click()
  await expect(win.getByText('Text recognized on 2 pages.')).toBeVisible({ timeout: 60_000 })
  expect(await hits('Scanned page one')).toBe(1)
  expect(requests.some((u) => u.endsWith('/tesseract/lang/engx.traineddata.gz'))).toBe(true)
  expect(requests.some((u) => u.endsWith('/tesseract/lang/eng.traineddata.gz'))).toBe(false)

  // Removing it drops it from the defaults too.
  await menu('edit-preferences')
  await win.getByTestId('pref-ocr-remove-engx').click()
  await expect(win.getByTestId('pref-ocr-imported')).toHaveCount(0)
  await expect(win.getByTestId('pref-ocr-none')).toBeVisible()
  await expect(win.getByTestId('pref-save')).toBeDisabled()
})
