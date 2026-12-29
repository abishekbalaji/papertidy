import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function launch(userDataDir?: string): Promise<void> {
  app = await launchApp(userDataDir ? { userDataDir } : {})
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
}

/** Opens the simple fixture's bytes as a new document without a file, as extract and merge do. */
async function openNew(name: string): Promise<string> {
  const bytes = [...readFileSync(fixture('simple').path)]
  const id = await win.evaluate(
    ([n, b]) => window.__papertidyTest?.openNew(n, new Uint8Array(b).buffer) ?? '',
    [name, bytes] as const
  )
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  return id
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

test('a new document has no file: it starts unsaved, and Save asks where to put it', async () => {
  await launch()
  const id = await openNew('Extracted.pdf')
  const tab = win.getByTestId('tab')
  await expect(tab).toHaveText(/Extracted\.pdf/)
  await expect(tab).toHaveAttribute('title', 'Extracted.pdf (not saved yet)')
  await expect(tab.locator('span.italic')).toHaveText('Extracted.pdf')
  await expect(win.getByTestId('tab-dirty')).toBeVisible()
  expect(await win.evaluate((d) => window.__papertidyTest?.edit(d).dirty, id)).toBe(true)
  await expect(win).toHaveTitle('• Extracted.pdf — PaperTidy')

  const out = join(makeTempDir('papertidy-new-'), 'kept.pdf')
  await stubDialogs(app, { save: out })
  await menu('file-save')
  await expect(win.getByTestId('tab-dirty')).toHaveCount(0)
  await expect(tab).toHaveText(/kept\.pdf/)
  await expect(tab.locator('span.italic')).toHaveCount(0)
  expect(readFileSync(out).subarray(0, 5).toString()).toBe('%PDF-')
  // Now it's a document with a file: Save writes there without asking.
  await menu('doc-rotate-right')
  await expect(win.getByTestId('tab-dirty')).toBeVisible()
  const before = readFileSync(out).length
  await stubDialogs(app, { save: join(makeTempDir('papertidy-new-'), 'not-used.pdf') })
  await menu('file-save')
  await expect(win.getByTestId('tab-dirty')).toHaveCount(0)
  expect(readFileSync(out).length).not.toBe(before)
})

test('closing a new document asks first, even with no edits', async () => {
  await launch()
  await openNew('Merged.pdf')
  // The tab's close button (a mouse target, outside the accessibility tree).
  await win.locator('button[aria-label="Close Merged.pdf"]').click()
  await expect(win.getByTestId('tab')).toHaveCount(0)
  expect((await shownMessages(app)).join(' ')).toContain('Merged.pdf')
})

test('crash recovery brings a new document back as a new document', async () => {
  const userData = makeTempDir('papertidy-ud-')
  await launch(userData)
  await openNew('Merged.pdf')
  await win.evaluate(() => window.__papertidyTest?.recoveryTick())
  const dir = join(userData, 'recovery')
  expect(existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.pdf')) : []).toHaveLength(1)
  const proc = app.process()
  const exited = new Promise((r) => proc.once('exit', r))
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'])
  else proc.kill('SIGKILL')
  await exited

  await launch(userData)
  const dialog = win.getByTestId('recovery-dialog')
  await expect(win.getByTestId('recovery-entry')).toHaveText(/Merged\.pdf.*Never saved/)
  await dialog.getByRole('button', { name: 'Restore' }).click()
  await expect(win.getByTestId('tab')).toHaveText(/Merged\.pdf/)
  await expect(win.getByTestId('tab').locator('span.italic')).toHaveText('Merged.pdf')
  await expect(win.getByTestId('tab-dirty')).toBeVisible()
})
