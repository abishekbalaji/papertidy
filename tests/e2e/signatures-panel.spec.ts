import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Verifying signatures (M9): the bar above the pages and the Signatures panel.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function panel(): Promise<void> {
  await win.getByTestId('signature-bar-open').click()
  await expect(win.getByTestId('signatures-panel')).toBeVisible()
}

const card = (n = 0) => win.getByTestId('signature-card').nth(n)

test('a self-signed signature: valid, signer not confirmed; details and certificate', async () => {
  await open('signed')
  const bar = win.getByTestId('signature-bar')
  await expect(bar).toHaveAttribute('data-level', 'caution')
  await expect(bar).toContainText('Signed by Grace Hopper · valid, signer not confirmed')
  await panel()
  await expect(card()).toHaveAttribute('data-level', 'caution')
  await expect(card()).toContainText('Valid, but the signer’s identity is unconfirmed')
  await expect(card()).toContainText('I approve this document')
  await expect(card().getByTestId('signature-lines')).toContainText('unchanged since it was signed')
  await expect(card().getByTestId('signature-lines')).toContainText('self-signed')
  await card().getByText('Certificate details').click()
  await expect(card()).toContainText('grace@example.com')
  await expect(card()).toContainText('SHA-256')
})

test('a changed byte: invalid', async () => {
  await open('signedTampered')
  await expect(win.getByTestId('signature-bar')).toHaveAttribute('data-level', 'invalid')
  await panel()
  await expect(card()).toContainText('Invalid: the signed content was altered')
})

test('a note added after signing: still valid, with the change listed as allowed', async () => {
  await open('signedAnnotated')
  await expect(win.getByTestId('signature-bar')).toHaveAttribute('data-level', 'caution')
  await panel()
  await expect(card().getByTestId('signature-lines')).toContainText('comments or markup (allowed)')
})

test('page content changed after signing: flagged', async () => {
  await open('signedChanged')
  await expect(win.getByTestId('signature-bar')).toHaveAttribute('data-level', 'invalid')
  await panel()
  await expect(card()).toContainText('Changed after signing')
  await expect(card().getByTestId('signature-lines')).toContainText('page content')
})

test('a CA-issued signature not trusted by PaperTidy names its issuer; two signatures are both listed', async () => {
  await open('signedTwice')
  await expect(win.getByTestId('signature-bar')).toContainText('2 signatures (Grace Hopper, Ada Lovelace)')
  await panel()
  await expect(win.getByTestId('signature-card')).toHaveCount(2)
  await expect(card(1)).toContainText('Folio Test Root CA')
  await expect(card(0).getByTestId('signature-lines')).toContainText('more signatures (allowed)')
  // "Show on page 2" goes to the second signature.
  await card(1).getByRole('button', { name: 'Show on page 2' }).click()
  await expect(win.getByTestId('page-indicator')).toContainText('2')
})

test('an unsigned form shows no bar; its empty signature field is in the panel', async () => {
  await open('forms')
  await expect(win.getByTestId('form-field').first()).toBeVisible()
  await expect(win.getByTestId('signature-bar')).toHaveCount(0)
  await win.getByRole('tab', { name: 'Signatures' }).click()
  await expect(win.getByTestId('signature-empty')).toContainText('signature')
})
