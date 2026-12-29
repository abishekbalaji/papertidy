import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// Digital IDs (M9): Preferences › Digital IDs creates, imports, exports and
// removes them; a remembered passphrase survives a restart, a typed one doesn't.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

const IDS = join(__dirname, '../fixtures/identities')

async function start(userData: string): Promise<void> {
  app = await launchApp({ userDataDir: userData })
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
}

async function prefs(): Promise<void> {
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('edit-preferences')?.click as () => void)()
  })
  await expect(win.getByTestId('preferences-dialog')).toBeVisible()
}

test('create a Digital ID, remember its passphrase across a restart, export its certificate, remove it', async () => {
  const userData = makeTempDir('papertidy-e2e-ids-')
  await start(userData)
  await prefs()
  await expect(win.getByTestId('ids-empty')).toBeVisible()
  await win.getByTestId('ids-create').click()
  const dlg = win.getByTestId('create-id-dialog')
  await dlg.getByTestId('id-name').fill('Grace Hopper')
  await dlg.getByTestId('id-email').fill('grace@example.com')
  await dlg.getByTestId('id-pass').fill('cobol-1959')
  await dlg.getByTestId('id-pass2').fill('cobol-195')
  await dlg.getByTestId('id-create').click()
  await expect(dlg.getByTestId('id-error')).toHaveText('The passphrases don’t match.')
  await dlg.getByTestId('id-pass2').fill('cobol-1959')
  // Remembering needs the OS keychain; on a machine without one the box is disabled.
  const canRemember = (await win.evaluate(() => window.papertidy.identities.list())).canRemember
  if (canRemember) await dlg.getByTestId('id-remember').check()
  await dlg.getByTestId('id-create').click()
  await expect(dlg).toHaveCount(0)
  // Preferences is still open, and its own Save wasn't triggered by the inner form.
  await expect(win.getByTestId('preferences-dialog')).toBeVisible()
  const row = win.getByTestId('id-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Grace Hopper')
  await expect(row).toContainText('Self-signed')
  // The private key's file is encrypted; the index holds no passphrase.
  const index = readFileSync(join(userData, 'identities', 'index.json'), 'utf8')
  expect(index).not.toContain('cobol-1959')

  const cer = join(makeTempDir('papertidy-e2e-cer-'), 'grace.cer')
  await stubDialogs(app, { save: cer })
  await row.getByRole('button', { name: 'Export certificate' }).click()
  // The file appears when main has written it.
  await expect.poll(() => (existsSync(cer) ? readFileSync(cer)[0] : null)).toBe(0x30)

  await app.close()
  await start(userData)
  const ids = await win.evaluate(() => window.papertidy.identities.list())
  expect(ids.ids).toHaveLength(1)
  expect(ids.ids[0]?.unlocked).toBe(canRemember)
  await prefs()
  if (canRemember) {
    await win.getByTestId('id-forget').click()
    await expect
      .poll(async () => (await win.evaluate(() => window.papertidy.identities.list())).ids[0]?.unlocked)
      .toBe(false)
  }
  await win.getByTestId('id-remove').click()
  await win.getByTestId('remove-id-confirm').click()
  await expect(win.getByTestId('ids-empty')).toBeVisible()
})

test('import a .p12: a wrong passphrase and an EC key are refused with the reason; the right one imports', async () => {
  await start(makeTempDir('papertidy-e2e-ids-'))
  await prefs()
  await stubDialogs(app, { open: [join(IDS, 'openssl-ec.p12')] })
  await win.getByTestId('ids-import').click()
  const pp = win.getByTestId('passphrase-dialog')
  await pp.getByTestId('pp-pass').fill('folio-test')
  await pp.getByTestId('pp-ok').click()
  await expect(pp.getByTestId('pp-error')).toContainText('RSA keys only')
  await pp.getByRole('button', { name: 'Cancel' }).click()

  await stubDialogs(app, { open: [join(IDS, 'openssl-modern.p12')] })
  await win.getByTestId('ids-import').click()
  await pp.getByTestId('pp-pass').fill('wrong')
  await pp.getByTestId('pp-ok').click()
  await expect(pp.getByTestId('pp-error')).toHaveText('The passphrase is wrong.')
  await pp.getByTestId('pp-pass').fill('folio-test')
  await pp.getByTestId('pp-ok').click()
  await expect(pp).toHaveCount(0)
  await expect(win.getByTestId('id-row')).toContainText('OpenSSL Modern Test')
  // Not remembered: unlocked for this session only.
  const ids = await win.evaluate(() => window.papertidy.identities.list())
  expect(ids.ids[0]).toMatchObject({ unlocked: true, remembered: false, source: 'imported' })
})
