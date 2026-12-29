import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

test('this document alone: numbered in place, one undo step', async () => {
  await open()
  await menu('doc-add-bates')
  await win.getByTestId('bates-prefix').fill('ACME')
  await expect(win.getByTestId('bates-sample')).toHaveText('ACME000001')
  await win.getByTestId('bates-save').click()
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Add Bates Numbers')
  const hits = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.search(id, 'ACME000002', 1, 2)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(hits).toBe(1)
})

test('a set of files: numbered copies in a folder, counting on; the open document is untouched', async () => {
  await open()
  await menu('doc-add-bates')
  await stubDialogs(app, { open: [fixture('outline').path] })
  await win.getByTestId('bates-add-files').click()
  await expect(win.getByTestId('bates-files').locator('li')).toHaveCount(2)
  await win.getByTestId('bates-prefix').fill('CASE-')
  await win.getByTestId('bates-start').fill('100')
  await win.getByTestId('bates-digits').fill('4')
  const dir = makeTempDir('papertidy-bates-')
  await stubDialogs(app, { open: [dir] })
  await win.getByTestId('bates-save').click()
  await expect.poll(() => readdirSync(dir).sort()).toEqual(['outline-bates.pdf', 'simple-bates.pdf'])
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const read = (name: string) => new mupdf.PDFDocument(new Uint8Array(readFileSync(join(dir, name))))
  const first = read('simple-bates.pdf')
  const second = read('outline-bates.pdf')
  expect(first.loadPage(0).toStructuredText('').asText()).toContain('CASE-0100')
  expect(first.loadPage(1).toStructuredText('').asText()).toContain('CASE-0101')
  // The second file carries on after the first's two pages.
  expect(second.loadPage(0).toStructuredText('').asText()).toContain('CASE-0102')
  const last = second.countPages() - 1
  expect(second.loadPage(last).toStructuredText('').asText()).toContain(`CASE-0${102 + last}`)
  expect(await edit()).toMatchObject({ dirty: false, undoLabel: null })
})
