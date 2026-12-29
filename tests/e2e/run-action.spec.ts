import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { newStep, type Action } from '../../src/shared/automation/actions'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// Tools > Run Action… (M18). Acceptance: a batch of 20 files with one
// corrupted finishes the other 19 and reports the failure.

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

/** Starts PaperTidy with these Actions saved. */
async function start(actions: Action[]): Promise<void> {
  const userData = makeTempDir('papertidy-e2e-run-')
  writeFileSync(join(userData, 'actions.json'), JSON.stringify({ version: 1, actions }))
  app = await launchApp({ userDataDir: userData })
  win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  await menu('tools-run-action')
  await expect(win.getByTestId('run-dialog')).toBeVisible()
}

/** A folder of `n` copies of `source`, named file-01.pdf…; the ones in `broken` are damaged. */
function folderOf(n: number, source: string, broken: readonly number[] = []): string {
  const dir = makeTempDir('papertidy-e2e-run-in-')
  for (let i = 1; i <= n; i++) {
    const p = join(dir, `file-${String(i).padStart(2, '0')}.pdf`)
    if (broken.includes(i)) writeFileSync(p, '%PDF-1.7\n1 0 obj << /Type /Catalog garbage')
    else copyFileSync(source, p)
  }
  return dir
}

async function choose(inputs: string, output: string): Promise<void> {
  const dlg = win.getByTestId('run-dialog')
  await stubDialogs(app, { open: [inputs] })
  await dlg.getByTestId('run-add-folder').click()
  await stubDialogs(app, { open: [output] })
  await dlg.getByTestId('run-folder').click()
}

const stamp: Action = {
  id: 'stamp',
  name: 'Stamp',
  steps: [newStep('watermark'), newStep('bates')]
}

test('20 files, one damaged: 19 done, the failure in the table and the log', async () => {
  await start([stamp])
  const inputs = folderOf(20, fixture('simple').path, [7])
  const output = makeTempDir('papertidy-e2e-run-out-')
  await choose(inputs, output)
  const dlg = win.getByTestId('run-dialog')
  await expect(dlg.getByTestId('run-count')).toHaveText('20 files')
  await expect(dlg.getByTestId('run-preview')).toHaveText('e.g. file-01-Stamp.pdf')
  await dlg.getByTestId('run-go').click()

  await expect(dlg.getByTestId('run-summary')).toContainText('19 done, 1 failed', { timeout: 60_000 })
  const rows = dlg.getByTestId('run-row')
  await expect(rows).toHaveCount(20)
  await expect(rows.nth(6)).toHaveAttribute('data-status', 'failed')
  await expect(rows.nth(6)).toContainText('file-07.pdf')
  await expect(rows.nth(6)).toContainText(/Failed: .*(damaged|couldn’t|open)/i)
  await expect(dlg.locator('[data-testid="run-row"][data-status="done"]')).toHaveCount(19)

  const written = readdirSync(output).sort()
  expect(written.filter((f) => f.endsWith('.pdf'))).toHaveLength(19)
  expect(written).toContain('papertidy-batch-log.txt')
  expect(written).not.toContain('file-07-Stamp.pdf')
  const log = readFileSync(join(output, 'papertidy-batch-log.txt'), 'utf8')
  expect(log).toMatch(/file-07\.pdf/)
  expect(log).toMatch(/19/)
  // The inputs are untouched (rule 1).
  expect(readFileSync(join(inputs, 'file-01.pdf'))).toEqual(readFileSync(fixture('simple').path))
})

test('an output that would replace an input is refused', async () => {
  await start([stamp])
  const inputs = folderOf(2, fixture('simple').path)
  await choose(inputs, inputs)
  const dlg = win.getByTestId('run-dialog')
  await dlg.getByTestId('run-pattern').fill('{name}')
  await dlg.getByTestId('run-existing').selectOption('replace')
  await dlg.getByTestId('run-go').click()

  await expect(dlg.getByTestId('run-summary')).toContainText('0 done, 2 failed', { timeout: 30_000 })
  await expect(dlg.getByTestId('run-row').first()).toContainText('would replace an input')
  expect(readFileSync(join(inputs, 'file-01.pdf'))).toEqual(readFileSync(fixture('simple').path))
})

test('existing outputs: Ask offers Replace; Skip leaves those files out', async () => {
  await start([stamp])
  const inputs = folderOf(3, fixture('simple').path)
  const output = makeTempDir('papertidy-e2e-run-out-')
  writeFileSync(join(output, 'file-02-Stamp.pdf'), 'old')
  await choose(inputs, output)
  const dlg = win.getByTestId('run-dialog')

  // Ask, then decline: nothing runs.
  await dlg.getByTestId('run-go').click()
  await expect(win.getByText('1 output already exists')).toBeVisible()
  await win.getByTestId('confirm-cancel').click()
  await expect(dlg.getByTestId('run-go')).toBeVisible()
  expect(readFileSync(join(output, 'file-02-Stamp.pdf'), 'utf8')).toBe('old')

  // Skip.
  await dlg.getByTestId('run-existing').selectOption('skip')
  await dlg.getByTestId('run-go').click()
  await expect(dlg.getByTestId('run-summary')).toContainText('2 done, 0 failed, 1 not run')
  await expect(dlg.getByTestId('run-row').nth(1)).toHaveAttribute('data-status', 'skipped')
  expect(readFileSync(join(output, 'file-02-Stamp.pdf'), 'utf8')).toBe('old')
})

test('Cancel stops after the file being worked on', async () => {
  // Text recognition takes a few seconds a file: time to cancel.
  await start([{ id: 'ocr', name: 'OCR', steps: [newStep('ocr')] }])
  const inputs = folderOf(6, fixture('scanned').path)
  const output = join(makeTempDir('papertidy-e2e-run-out-'), 'out')
  mkdirSync(output)
  await choose(inputs, output)
  const dlg = win.getByTestId('run-dialog')
  await dlg.getByTestId('run-go').click()
  await expect(dlg.getByTestId('run-row').first()).toHaveAttribute('data-status', 'working')
  await dlg.getByTestId('run-cancel').click()

  await expect(dlg.getByTestId('run-summary')).toContainText('not run', { timeout: 60_000 })
  const done = await dlg.locator('[data-testid="run-row"][data-status="done"]').count()
  expect(done).toBeGreaterThanOrEqual(1)
  expect(done).toBeLessThan(6)
  await expect(dlg.locator('[data-testid="run-row"][data-status="skipped"]').first()).toContainText(
    'Not run (cancelled)'
  )
  expect(readdirSync(output).filter((f) => f.endsWith('.pdf'))).toHaveLength(done)
  await dlg.getByTestId('run-close').click()
  await expect(win.getByTestId('run-dialog')).toBeHidden()
})
