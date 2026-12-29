import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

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

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

/** The saved file's watermark layer and how many pages draw a PaperTidy watermark. */
async function inspect(path: string): Promise<{ layer: string | null; pages: number }> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = new mupdf.PDFDocument(new Uint8Array(readFileSync(path)))
  const ocgs = d.getTrailer().get('Root', 'OCProperties', 'OCGs')
  const layer =
    ocgs.isArray() && ocgs.length > 0 ? ocgs.get(0).get('Usage', 'PageElement', 'Subtype').toString() : null
  let pages = 0
  for (let p = 0; p < d.countPages(); p++) {
    const xo = d.findPage(p).get('Resources', 'XObject')
    let marks = 0
    if (xo.isDictionary())
      xo.forEach((v) => {
        if (v.get('FolioContent', 'Kind').toString() === '/Watermark') marks++
      })
    if (marks > 0) pages++
  }
  return { layer, pages }
}

test('add a text watermark on chosen pages, save, then remove it; each step undoes', async () => {
  const path = join(makeTempDir('papertidy-wm-'), 'doc.pdf')
  copyFileSync(fixture('simple').path, path)
  await open(path)
  await menu('doc-add-watermark')
  const dlg = win.getByTestId('watermark-dialog')
  await expect(dlg).toBeVisible()
  await expect(win.getByTestId('wm-preview')).toBeVisible()
  await win.getByTestId('wm-text').fill('CONFIDENTIAL')
  await win.getByTestId('wm-anchor-top').click()
  await win.getByTestId('wm-pages').fill('2')
  await win.getByTestId('wm-save').click()
  await expect(dlg).toBeHidden()
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Add Watermark')
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  expect(await inspect(path)).toEqual({ layer: '/Watermark', pages: 1 })

  await menu('doc-remove-watermarks')
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Remove Watermarks')
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  expect(await inspect(path)).toEqual({ layer: null, pages: 0 })
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  // One destructive step is undoable at a time (D-023): Remove can be redone.
  await expect.poll(async () => (await edit())?.redoLabel).toBe('Remove Watermarks')
})

test('a page range the document doesn’t have is explained, and nothing is added', async () => {
  await open(fixture('simple').path)
  await menu('doc-add-watermark')
  await win.getByTestId('wm-pages').fill('9')
  await expect(win.getByTestId('wm-save')).toBeDisabled()
  await expect(win.getByTestId('watermark-dialog')).toContainText('9')
})
