import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubDialogs, stubMessageBox } from './launch'

let app: ElectronApplication
let win: Page
let doc: string
let mupdf: MupdfModule

test.beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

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

const cell = (page: number) => win.locator(`[data-testid="organizer-page"][data-page="${page}"]`)

/** "Organizer page N" of each page of a PDF file, as numbers. */
function pagesOf(path: string): number[] {
  const d = new mupdf.PDFDocument(new Uint8Array(readFileSync(path)))
  const out: number[] = []
  for (let i = 0; i < d.countPages(); i++) {
    const m = /Organizer page (\d+)/.exec(d.loadPage(i).toStructuredText('').asText())
    out.push(Number(m?.[1] ?? 0))
  }
  return out
}

test('extract the selected pages into a new document; the original is untouched', async () => {
  await open('organizer')
  await menu('doc-organize')
  await cell(1).click()
  await cell(3).click({ modifiers: ['Shift'] })
  await win.getByRole('button', { name: 'Extract pages…' }).click()
  const dlg = win.getByTestId('extract-dialog')
  await expect(dlg.getByTestId('extract-pages')).toHaveValue('2-4')
  await dlg.getByRole('button', { name: 'Extract' }).click()
  const tabs = win.getByTestId('tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveText(/organizer \(pages 2-4\)\.pdf/)
  await expect(tabs.nth(1).locator('span.italic')).toBeVisible()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 3')
  // Its bookmarks are the ones into those pages (their contents: tests/engine/assemble.test.ts).
  await win.getByRole('tab', { name: 'Bookmarks' }).click()
  await expect(win.getByTestId('outline')).toContainText('Part A')
  await expect(win.getByTestId('outline')).toContainText('Part B')
  // The original is as it was.
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(false)
})

test('extract includes unsaved changes', async () => {
  await open('organizer')
  await menu('doc-rotate-right')
  await menu('doc-extract-pages')
  const dlg = win.getByTestId('extract-dialog')
  await expect(dlg.getByTestId('extract-pages')).toHaveValue('1')
  await dlg.getByRole('button', { name: 'Extract' }).click()
  await expect(win.getByTestId('tab')).toHaveCount(2)
  const newDoc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  const landscape = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageSizes(id)
    return r?.ok ? r.value.map((s) => s.width > s.height) : []
  }, newDoc)
  expect(landscape).toEqual([true])
})

test('split every 2 pages into a folder', async () => {
  await open('organizer')
  const dir = makeTempDir('papertidy-split-')
  await stubDialogs(app, { open: [dir] })
  await menu('doc-split')
  const dlg = win.getByTestId('split-dialog')
  await dlg.getByTestId('split-every-pages').fill('2')
  await expect(dlg.getByTestId('split-summary')).toHaveText('Makes 3 files.')
  await dlg.getByRole('button', { name: 'Split…' }).click()
  await expect(win.getByText(/Split into 3 files in papertidy-split-/)).toBeVisible()
  expect(readdirSync(dir).sort()).toEqual(['organizer-01.pdf', 'organizer-02.pdf', 'organizer-03.pdf'])
  expect(pagesOf(join(dir, 'organizer-02.pdf'))).toEqual([3, 4])
})

test('split at bookmarks names the files after them; replacing files asks first', async () => {
  await open('organizer')
  const dir = makeTempDir('papertidy-split-')
  await stubDialogs(app, { open: [dir] })
  await menu('doc-split')
  let dlg = win.getByTestId('split-dialog')
  await dlg.getByTestId('split-mode-bookmarks').check()
  await expect(dlg).toContainText('At each top-level bookmark (2)')
  await dlg.getByRole('button', { name: 'Split…' }).click()
  await expect(win.getByText(/Split into 2 files/)).toBeVisible()
  expect(readdirSync(dir).sort()).toEqual(['organizer-01 Part A.pdf', 'organizer-02 Part B.pdf'])
  expect(pagesOf(join(dir, 'organizer-02 Part B.pdf'))).toEqual([4, 5, 6])

  // Again into the same folder: Cancel writes nothing, Replace writes.
  await stubMessageBox(app, 1)
  await menu('doc-split')
  dlg = win.getByTestId('split-dialog')
  await dlg.getByTestId('split-mode-bookmarks').check()
  await dlg.getByRole('button', { name: 'Split…' }).click()
  await expect(win.getByText('Split cancelled. Nothing was written.')).toBeVisible()
  expect((await shownMessages(app)).join(' ')).toContain('Replace 2 files in')
  await stubMessageBox(app, 0)
  await menu('doc-split')
  dlg = win.getByTestId('split-dialog')
  await dlg.getByTestId('split-ranges').fill('1, 2-')
  await dlg.getByRole('button', { name: 'Split…' }).click()
  await expect
    .poll(() => readdirSync(dir).sort())
    .toEqual(['organizer-01 Part A.pdf', 'organizer-01.pdf', 'organizer-02 Part B.pdf', 'organizer-02.pdf'])
})

test('the split dialog explains what is wrong', async () => {
  await open('simple')
  await menu('doc-split')
  const dlg = win.getByTestId('split-dialog')
  await dlg.getByTestId('split-ranges').fill('1, 7')
  await expect(dlg.getByTestId('split-summary')).toHaveText('There is no page 7: the document has 2 pages.')
  await expect(dlg.getByRole('button', { name: 'Split…' })).toBeDisabled()
  await dlg.getByTestId('split-mode-bookmarks').check()
  await expect(dlg.getByTestId('split-summary')).toHaveText('This document has no bookmarks.')
})
