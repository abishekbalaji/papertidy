import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { readActionFile } from '../../src/shared/automation/actions'
import { launchApp, makeTempDir } from './launch'

// Tools > Actions… (M18): make an Action, save it, reopen it; export and
// import it as a file; delete it. Saved Actions are the file the CLI reads.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

test('make, save, reopen, export, import, delete', async () => {
  app = await launchApp()
  win = await app.firstWindow()
  // The renderer listens for menu commands once it has drawn.
  await expect(win.getByTestId('welcome')).toBeVisible()
  await menu('tools-actions')
  const dlg = win.getByTestId('actions-dialog')
  await expect(dlg.getByTestId('actions-list')).toContainText('No Actions yet.')

  await dlg.getByTestId('action-new').click()
  await dlg.getByTestId('action-name').fill('Scan prep')
  await dlg.getByTestId('action-add-step').selectOption('watermark')
  await dlg.getByTestId('step-watermark-text').fill('CONFIDENTIAL')
  await dlg.getByTestId('action-add-step').selectOption('headerFooter')
  await dlg.getByTestId('step-slot-footerCenter').fill('{filename} p. {page}')
  await dlg.getByTestId('action-add-step').selectOption('security')
  // Move the security step above the header and footer.
  await dlg.getByTestId('action-step').nth(2).getByRole('button', { name: 'Move up' }).click()
  await expect(dlg.getByTestId('action-step')).toHaveText([
    /Watermark “CONFIDENTIAL”/,
    /Security/,
    /Header & footer: \{filename\} p\. \{page\}/
  ])
  await dlg.getByTestId('action-save').click()
  await expect(win.getByText('Saved “Scan prep”')).toBeVisible()

  // Saved where the CLI finds it.
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'))
  const file = JSON.parse(readFileSync(join(userData, 'actions.json'), 'utf8')) as {
    actions: { name: string; steps: { kind: string }[] }[]
  }
  expect(file.actions.map((a) => [a.name, a.steps.map((s) => s.kind)])).toEqual([
    ['Scan prep', ['watermark', 'security', 'headerFooter']]
  ])
  // No passwords in it.
  expect(JSON.stringify(file)).not.toMatch(/password":\s*"/)

  // Close and reopen: still there.
  await dlg.getByTestId('actions-close').click()
  await menu('tools-actions')
  await expect(dlg.getByTestId('action-item')).toHaveText(['Scan prep'])
  await expect(dlg.getByTestId('action-step')).toHaveCount(3)

  // Export to a file, then import it back: a second copy, renamed.
  const dir = makeTempDir('papertidy-e2e-actions-')
  const target = join(dir, 'scan-prep.papertidy-action.json')
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: p })
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [p] })
  }, target)
  await dlg.getByTestId('action-export').click()
  await expect(win.getByText('Exported “scan-prep.papertidy-action.json”')).toBeVisible()
  expect(readActionFile(readFileSync(target, 'utf8'))?.name).toBe('Scan prep')
  await dlg.getByTestId('action-import').click()
  await expect(dlg.getByTestId('action-item')).toHaveText(['Scan prep', 'Scan prep (2)'])

  // Delete the copy.
  await dlg.getByTestId('action-delete').click()
  await win.getByTestId('confirm-ok').click()
  await expect(dlg.getByTestId('action-item')).toHaveText(['Scan prep'])

  // An Action can't be saved without a step.
  await dlg.getByTestId('action-new').click()
  await dlg.getByTestId('action-save').click()
  await expect(win.getByText('This Action can’t be saved')).toBeVisible()
})
