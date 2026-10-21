import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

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
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const types = () =>
  win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.map((a) => a.type) : []
  }, doc)

test('export to XFDF, then import into another document as one undo step', async () => {
  const out = join(makeTempDir('folio-xfdf-'), 'notes.xfdf')
  await open('foreignAnnots')
  await stubDialogs(app, { save: out })
  await menu('file-export-xfdf')
  await expect(win.getByText('Exported 8 annotations to notes.xfdf')).toBeVisible()
  const xml = readFileSync(out, 'utf8')
  expect(xml).toContain('<xfdf xmlns="http://ns.adobe.com/xfdf/"')
  expect(xml).toContain('name="acro-square-1"')
  await app.close()

  await open('simple')
  await stubDialogs(app, { open: [out] })
  await menu('file-import-xfdf')
  await expect(win.getByText('Imported the annotations from notes.xfdf')).toBeVisible()
  await expect
    .poll(types)
    .toEqual(['Square', 'Highlight', 'Caret', 'Text', 'Text', 'Text', 'FreeText', 'Ink'])
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).undoLabel, doc)).toBe('Import Annotations')
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect.poll(types).toEqual([])
})

test('a file that isn’t XFDF is refused with a message, and nothing changes', async () => {
  const bad = join(makeTempDir('folio-xfdf-'), 'bad.xfdf')
  writeFileSync(bad, '<html><body>not annotations</body></html>')
  await open('simple')
  await stubDialogs(app, { open: [bad] })
  await menu('file-import-xfdf')
  await expect(win.getByText('This isn’t an XFDF file Folio can read.')).toBeVisible()
  expect(await types()).toEqual([])
  expect(await win.evaluate((id) => window.__folioTest?.edit(id).dirty, doc)).toBe(false)
})
