import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// File > Document Properties… (M13): description, document, fonts and security.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string, password?: string, path = fixture(name).path): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  if (password !== undefined) {
    await win.getByTestId('password-input').fill(password)
    await win.getByTestId('password-submit').click()
  }
  await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function properties(): Promise<void> {
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('file-properties')?.click as () => void)()
  })
  await expect(win.getByTestId('properties-dialog')).toBeVisible()
}

const tab = (t: string) => win.getByTestId(`properties-tab-${t}`).click()

test('description, document, fonts and security of a full document', async () => {
  await open('properties')
  await properties()
  await expect(win.getByTestId('properties-title')).toHaveValue('Quarterly Report')
  await expect(win.getByTestId('properties-author')).toHaveValue('Jane Example')
  await expect(win.getByTestId('properties-subject')).toHaveValue('North region figures')
  await expect(win.getByTestId('properties-keywords')).toHaveValue('finance, quarterly; north')
  await expect(win.getByTestId('properties-producer')).toHaveText('Folio fixtures (MuPDF)')
  await expect(win.getByTestId('properties-created')).toContainText('2026')

  await tab('document')
  await expect(win.getByTestId('properties-version')).toHaveText(/^PDF 1\.\d$/)
  await expect(win.getByTestId('properties-pages')).toHaveText('4')
  const sizes = win.getByTestId('properties-page-size')
  await expect(sizes).toHaveCount(3)
  await expect(sizes.nth(0)).toHaveText('Letter, 8.5 × 11 in (216 × 279 mm): pages 1-2')
  await expect(sizes.nth(2)).toContainText('A4 landscape')
  await expect(win.getByTestId('properties-tagged')).toHaveText('Yes')
  await expect(win.getByTestId('properties-xmp')).toHaveText('Yes')
  await expect(win.getByTestId('properties-linearized')).toHaveText('No')
  await expect(win.getByTestId('properties-size')).toContainText('KB')

  await tab('fonts')
  const fonts = win.getByTestId('properties-font')
  await expect(fonts).toHaveCount(3)
  await expect(fonts.filter({ hasText: 'Times-Roman' })).toContainText('Not embedded')
  await expect(fonts.filter({ hasText: 'Times-Bold' })).toContainText('Embedded subset')
  await expect(fonts.filter({ hasText: 'Helvetica' })).toContainText('1, 3-4')

  await tab('security')
  await expect(win.getByTestId('properties-encryption')).toHaveText('None')
  await expect(win.locator('[data-testid^="perm-"][data-allowed="false"]')).toHaveCount(0)
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('properties-dialog')).toBeHidden()
})

test('a restricted file reports its permissions; an encrypted one its open password', async () => {
  await open('ownerRestricted')
  await properties()
  await tab('security')
  await expect(win.getByTestId('properties-encryption')).not.toHaveText('None')
  await expect(win.getByTestId('properties-open-password')).toContainText('None')
  for (const p of ['print', 'copy', 'edit', 'comments'])
    await expect(win.getByTestId(`perm-${p}`)).toHaveAttribute('data-allowed', 'false')
  await app.close()

  await open('userPassword', fixture('userPassword').userPassword)
  await properties()
  await tab('security')
  await expect(win.getByTestId('properties-encryption')).toContainText('AES')
  await expect(win.getByTestId('properties-open-password')).toHaveText('Required to open')
})

test('a linearized file says so; a document without XMP or tags too', async () => {
  await open('linearizedFlag')
  await properties()
  await tab('document')
  await expect(win.getByTestId('properties-linearized')).toHaveText('Yes (linearized)')
  await expect(win.getByTestId('properties-tagged')).toHaveText('No')
  await expect(win.getByTestId('properties-xmp')).toHaveText('No')
  await expect(win.getByTestId('properties-page-size')).toHaveText('Letter, 8.5 × 11 in (216 × 279 mm)')
})

test('edit the title, author, subject and keywords: one undo step, saved in Info and XMP', async () => {
  const path = join(makeTempDir('papertidy-e2e-properties-'), 'properties.pdf')
  copyFileSync(fixture('properties').path, path)
  await open('properties', undefined, path)
  const doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await properties()
  await expect(win.getByTestId('properties-apply')).toBeDisabled()
  await win.getByTestId('properties-title').fill('Annual Report 2026')
  await win.getByTestId('properties-author').fill('Ana PaperTidy')
  await win.getByTestId('properties-subject').fill('')
  await win.getByTestId('properties-keywords').fill('annual; finance')
  await win.getByTestId('properties-apply').click()
  await expect(win.getByTestId('properties-apply')).toBeDisabled()
  await expect(win.getByTestId('properties-title')).toHaveValue('Annual Report 2026')
  const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)
  expect((await edit())?.undoLabel).toBe('Edit Document Properties')
  await win.keyboard.press('Escape')

  // Undo and redo, then reopen the dialog: the values follow.
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await properties()
  await expect(win.getByTestId('properties-title')).toHaveValue('Quarterly Report')
  await win.keyboard.press('Escape')
  await win.evaluate((id) => window.__papertidyTest?.redo(id), doc)

  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('file-save')?.click as () => void)()
  })
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const saved = mupdf.Document.openDocument(readFileSync(path), 'application/pdf').asPDF()
  expect(saved?.getMetaData('info:Title')).toBe('Annual Report 2026')
  expect(saved?.getMetaData('info:Subject')).toBeUndefined()
  const xmp = new TextDecoder().decode(
    saved?.getTrailer().get('Root').get('Metadata').readStream().asUint8Array()
  )
  expect(xmp).toContain('<rdf:li xml:lang="x-default">Annual Report 2026</rdf:li>')
  expect(xmp).toContain('<pdf:Keywords>annual; finance</pdf:Keywords>')
  expect(xmp).not.toContain('Quarterly Report')
})

test('a restricted document’s description is read-only', async () => {
  await open('ownerRestricted')
  await properties()
  await expect(win.getByTestId('properties-readonly')).toBeVisible()
  await expect(win.getByTestId('properties-apply')).toHaveCount(0)
  await expect(win.getByTestId('properties-title')).toHaveAttribute('readonly', '')
})
