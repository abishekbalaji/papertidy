import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { newStep, type Action } from '../../src/shared/automation/actions'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// Tools > Watch Folder… (M18): files dropped in the watched folder run
// through the Action into the output folder, each once; a failure is logged.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

const stamp: Action = { id: 'stamp', name: 'Stamp', steps: [newStep('watermark')] }

async function start(): Promise<void> {
  const userData = makeTempDir('papertidy-e2e-watch-')
  writeFileSync(join(userData, 'actions.json'), JSON.stringify({ version: 1, actions: [stamp] }))
  app = await launchApp({ userDataDir: userData })
  win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('tools-watch-folder')?.click as () => void)()
  })
  await expect(win.getByTestId('watch-dialog')).toBeVisible()
}

async function folders(watched: string, output: string): Promise<void> {
  const dlg = win.getByTestId('watch-dialog')
  await stubDialogs(app, { open: [watched] })
  await dlg.getByTestId('watch-folder').click()
  await expect(dlg.getByText(/None yet/)).toHaveCount(1)
  await stubDialogs(app, { open: [output] })
  await dlg.getByTestId('watch-output').click()
  await expect(dlg.getByText(/None yet/)).toHaveCount(0)
}

test('new files run through the Action; a damaged one is logged; Stop stops', async () => {
  test.setTimeout(60_000)
  await start()
  const watched = makeTempDir('papertidy-e2e-watch-in-')
  const output = makeTempDir('papertidy-e2e-watch-out-')
  copyFileSync(fixture('simple').path, join(watched, 'already.pdf'))
  await folders(watched, output)
  const dlg = win.getByTestId('watch-dialog')
  await dlg.getByTestId('watch-start').click()
  await expect(dlg.getByTestId('watch-status')).toContainText('Waiting for files.')

  copyFileSync(fixture('simple').path, join(watched, 'new.pdf'))
  writeFileSync(join(watched, 'bad.pdf'), '%PDF-1.7\nnot really')
  const lines = dlg.getByTestId('watch-line')
  await expect(lines).toHaveCount(2, { timeout: 20_000 })
  await expect(dlg.locator('[data-testid="watch-line"][data-ok="true"]')).toContainText('new-Stamp.pdf')
  await expect(dlg.locator('[data-testid="watch-line"][data-ok="false"]')).toContainText('bad.pdf')

  const written = readdirSync(output).sort()
  expect(written).toEqual(['new-Stamp.pdf', 'papertidy-watch-log.txt'])
  const log = readFileSync(join(output, 'papertidy-watch-log.txt'), 'utf8')
  expect(log).toMatch(/OK .*new\.pdf → new-Stamp\.pdf/)
  expect(log).toMatch(/FAILED .*bad\.pdf/)
  // The watched files are untouched (rule 1).
  expect(readFileSync(join(watched, 'new.pdf'))).toEqual(readFileSync(fixture('simple').path))

  // Closing the window keeps watching.
  await dlg.getByTestId('watch-close').click()
  copyFileSync(fixture('simple').path, join(watched, 'later.pdf'))
  await expect.poll(() => existsSync(join(output, 'later-Stamp.pdf')), { timeout: 20_000 }).toBe(true)

  // Stop: nothing more.
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('tools-watch-folder')?.click as () => void)()
  })
  await win.getByTestId('watch-stop').click()
  await expect(win.getByTestId('watch-start')).toBeVisible()
  copyFileSync(fixture('simple').path, join(watched, 'after-stop.pdf'))
  await win.waitForTimeout(7_000)
  expect(existsSync(join(output, 'after-stop-Stamp.pdf'))).toBe(false)
})

test('the output folder can’t be the watched folder', async () => {
  await start()
  const watched = makeTempDir('papertidy-e2e-watch-in-')
  await folders(watched, watched)
  await win.getByTestId('watch-dialog').getByTestId('watch-start').click()
  await expect(win.getByText('The output folder can’t be the watched folder.')).toBeVisible()
  await expect(win.getByTestId('watch-start')).toBeVisible()
})
