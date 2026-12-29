import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// Document > Security… (M13): encrypt, restrict, unlock, remove; undo;
// saving keeps the new security; reopening asks for the password.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-e2e-security-'), fixture(name).file)
  copyFileSync(fixture(name).path, path)
  return path
}

async function open(path: string, password?: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  if (password !== undefined) {
    await win.getByTestId('password-input').fill(password)
    await win.getByTestId('password-submit').click()
  }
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

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

async function securityTab(): Promise<void> {
  await menu('file-properties')
  await win.getByTestId('properties-tab-security').click()
}

async function fileOnDisk(path: string, password?: string) {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = mupdf.Document.openDocument(readFileSync(path), 'application/pdf').asPDF()
  if (!d) throw new Error('not a PDF')
  const needs = d.needsPassword()
  if (password) d.authenticatePassword(password)
  return {
    needs,
    encryption: d.getMetaData('encryption'),
    copy: d.hasPermission('copy'),
    print: d.hasPermission('print')
  }
}

test('acceptance: encrypt with an open password and restrictions; Save keeps it; reopening asks for the password', async () => {
  const path = copyOf('properties')
  await open(path)
  await menu('doc-security')
  const dlg = win.getByTestId('security-dialog')
  await expect(dlg.getByTestId('security-current')).toHaveText('Now: no security.')
  await dlg.getByTestId('security-password').check()
  await dlg.getByTestId('security-open').fill('papertidy-open')
  await dlg.getByTestId('security-open-confirm').fill('papertidy-open')
  await dlg.getByTestId('security-restrict').check()
  await dlg.getByTestId('security-owner').fill('folio-owner')
  await dlg.getByTestId('security-owner-confirm').fill('folio-owner')
  await dlg.getByTestId('security-allow-copy').uncheck()
  await dlg.getByTestId('security-print').selectOption('low')
  await dlg.getByTestId('security-apply').click()
  await expect(win.getByText('Security changed.')).toBeVisible()
  expect((await edit())?.undoLabel).toBe('Change Security')

  // PaperTidy holds the permissions password now: everything allowed in this session.
  await securityTab()
  await expect(win.getByTestId('properties-encryption')).toHaveText('Standard V5 R6 256-bit AES')
  await expect(win.getByTestId('properties-open-password')).toHaveText('Required to open')
  await expect(win.getByTestId('perm-copy')).toHaveAttribute('data-allowed', 'false')
  await win.keyboard.press('Escape')

  // Undo: back to no security; redo: encrypted again (the tab knows both passwords).
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await securityTab()
  await expect(win.getByTestId('properties-encryption')).toHaveText('None')
  await win.keyboard.press('Escape')
  await win.evaluate((id) => window.__papertidyTest?.redo(id), doc)
  await securityTab()
  await expect(win.getByTestId('properties-encryption')).toContainText('AES')
  await win.keyboard.press('Escape')

  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  expect(await fileOnDisk(path)).toMatchObject({ needs: true })
  expect(await fileOnDisk(path, 'papertidy-open')).toMatchObject({
    encryption: 'Standard V5 R6 256-bit AES',
    copy: false,
    print: true
  })
  await app.close()

  // Reopening asks for the password; with the open password the restrictions apply.
  await open(path, 'papertidy-open')
  await securityTab()
  await expect(win.getByTestId('perm-copy')).toHaveAttribute('data-allowed', 'false')
  await expect(win.getByTestId('perm-print')).toContainText('low resolution')
})

test('a restricted document: unlock with the permissions password, then remove security', async () => {
  const path = copyOf('ownerRestricted')
  await open(path)
  await menu('doc-security')
  await win.getByTestId('security-unlock-password').fill('not-it')
  await win.getByTestId('security-unlock').click()
  await expect(win.getByTestId('security-unlock-wrong')).toBeVisible()
  await win.getByTestId('security-unlock-password').fill(fixture('ownerRestricted').ownerPassword ?? '')
  await win.getByTestId('security-unlock').click()
  await expect(win.getByTestId('security-current')).toContainText('Now:')
  await win.getByTestId('security-none').check()
  await win.getByTestId('security-apply').click()
  await expect(win.getByText('Security removed.')).toBeVisible()
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  expect(await fileOnDisk(path)).toMatchObject({ needs: false, encryption: 'None', copy: true })
})

test('choices are checked before anything changes', async () => {
  await open(copyOf('simple'))
  await menu('doc-security')
  const problem = win.getByTestId('security-problem')
  await expect(problem).toHaveText('The document has no security to remove.')
  await win.getByTestId('security-password').check()
  await win.getByTestId('security-open').fill('one')
  await win.getByTestId('security-open-confirm').fill('two')
  await expect(problem).toHaveText('The open password and its confirmation don’t match.')
  await win.getByTestId('security-open-confirm').fill('one')
  await expect(problem).toHaveCount(0)
  await win.getByTestId('security-restrict').check()
  await win.getByTestId('security-owner').fill('one')
  await win.getByTestId('security-owner-confirm').fill('one')
  await expect(problem).toHaveText('The permissions password must be different from the open password.')
  await win.getByTestId('security-owner').fill('a,b')
  await win.getByTestId('security-owner-confirm').fill('a,b')
  await expect(problem).toContainText('comma')
  await win.getByTestId('security-method').selectOption('aes-128')
  await win.getByTestId('security-owner').fill('пароль')
  await win.getByTestId('security-owner-confirm').fill('пароль')
  await expect(problem).toContainText('AES 256-bit')
  await expect(win.getByTestId('security-apply')).toBeDisabled()
  // Allowing comments allows forms too.
  await win.getByTestId('security-allow-comments').check()
  await expect(win.getByTestId('security-allow-fillForms')).toBeChecked()
  await expect(win.getByTestId('security-allow-fillForms')).toBeDisabled()
  expect((await edit())?.dirty).toBe(false)
})
