import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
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

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

/** Pages of a saved file that carry a PaperTidy background. */
async function backgroundPages(path: string): Promise<number[]> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = new mupdf.PDFDocument(new Uint8Array(readFileSync(path)))
  const out: number[] = []
  for (let p = 0; p < d.countPages(); p++) {
    const xo = d.findPage(p).get('Resources', 'XObject')
    let n = 0
    if (xo.isDictionary())
      xo.forEach((v) => {
        if (v.get('FolioContent', 'Kind').toString() === '/Background') n++
      })
    if (n > 0) out.push(p)
  }
  return out
}

test('a colour background on every page, then a picture on page 2 only, then removed', async () => {
  const path = join(makeTempDir('papertidy-bg-'), 'doc.pdf')
  copyFileSync(fixture('simple').path, path)
  await open(path)
  await menu('doc-add-background')
  const dlg = win.getByTestId('background-dialog')
  await expect(dlg).toBeVisible()
  await win.getByTestId('bg-swatch-light-blue').click()
  await win.getByTestId('bg-save').click()
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Add Background')
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  expect(await backgroundPages(path)).toEqual([0, 1])

  const mupdf = await loadMupdf()
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 20, 10], false)
  pm.clear(200)
  const png = join(makeTempDir('papertidy-bgimg-'), 'paper.png')
  writeFileSync(png, pm.asPNG())
  await menu('doc-add-background')
  await win.getByTestId('bg-kind-image').check()
  await stubDialogs(app, { open: [png] })
  await win.getByTestId('bg-pick-image').click()
  await win.getByTestId('bg-pages').fill('2')
  await win.getByTestId('bg-save').click()
  await expect.poll(async () => (await edit())?.dirty).toBe(true)
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  // Replace took out the colour everywhere; the picture is on page 2.
  expect(await backgroundPages(path)).toEqual([1])

  await menu('doc-remove-backgrounds')
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Remove Backgrounds')
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  expect(await backgroundPages(path)).toEqual([])
})
