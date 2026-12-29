import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): { path: string; original: Buffer } {
  const path = join(makeTempDir('papertidy-recover-'), 'doc.pdf')
  copyFileSync(fixture(name).path, path)
  return { path, original: readFileSync(path) }
}

async function launch(userDataDir: string, files: string[] = []): Promise<void> {
  app = await launchApp({ userDataDir, args: files })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  if (files.length > 0) await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

const active = () => win.evaluate(() => window.__papertidyTest?.activeDoc() ?? '')
const edit = (docId: string) => win.evaluate((id) => window.__papertidyTest?.edit(id), docId)

async function rotate(): Promise<void> {
  const id = await active()
  const before = (await edit(id))?.version ?? 0
  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(id))?.version).toBe(before + 1)
}

const tick = () => win.evaluate(() => window.__papertidyTest?.recoveryTick())

/** Recovered PDFs waiting in userData/recovery. */
function entries(userData: string): string[] {
  const dir = join(userData, 'recovery')
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.pdf')) : []
}

/** Like a crash or power loss: the whole app dies with no chance to clean up. */
async function kill(): Promise<void> {
  const proc = app.process()
  const exited = new Promise((r) => proc.once('exit', r))
  // The whole tree, or the renderer and GPU processes keep holding the single-instance lock.
  if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'])
  else proc.kill('SIGKILL')
  await exited
}

const landscape = async (): Promise<boolean> => {
  const b = await win.getByTestId('page-slot').first().boundingBox()
  return (b?.width ?? 0) > (b?.height ?? 0)
}

test('unsaved changes are written aside and removed once saved or closed', async () => {
  const userData = makeTempDir('papertidy-ud-')
  const f = copyOf('simple')
  await launch(userData, [f.path])
  await tick()
  expect(entries(userData)).toEqual([]) // nothing unsaved

  await rotate()
  await tick()
  expect(entries(userData)).toHaveLength(1)
  await menu('file-save')
  await expect.poll(() => entries(userData)).toEqual([])

  await rotate()
  await tick()
  expect(entries(userData)).toHaveLength(1)
  await menu('file-close-tab') // the launcher answers Don't Save
  await expect.poll(() => entries(userData)).toEqual([])
})

test('after a crash the next start offers the changes; Restore reopens them unsaved and Save writes the original file', async () => {
  const userData = makeTempDir('papertidy-ud-')
  const f = copyOf('simple')
  await launch(userData, [f.path])
  await rotate()
  await tick()
  await kill()
  expect(entries(userData)).toHaveLength(1)

  await launch(userData)
  const dialog = win.getByTestId('recovery-dialog')
  await expect(dialog).toBeVisible()
  await expect(win.getByTestId('recovery-entry')).toHaveText(
    new RegExp(`doc\\.pdf.*${f.path.replace(/[\\.]/g, '\\$&')}`)
  )
  // A choice is required.
  await win.keyboard.press('Escape')
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'Restore' }).click()
  await expect(dialog).toBeHidden()
  await expect(win.getByTestId('tab')).toHaveText(/doc\.pdf/)
  await expect(win.getByTestId('tab-dirty')).toBeVisible()
  await expect.poll(landscape).toBe(true)
  expect(readFileSync(f.path).equals(f.original)).toBe(true)

  await menu('file-save')
  await expect(win.getByTestId('tab-dirty')).toHaveCount(0)
  expect(readFileSync(f.path).equals(f.original)).toBe(false)
  await expect.poll(() => entries(userData)).toEqual([])
})

test('Discard deletes the changes; a clean quit leaves nothing to recover', async () => {
  const userData = makeTempDir('papertidy-ud-')
  const f = copyOf('simple')
  await launch(userData, [f.path])
  await rotate()
  await tick()
  await kill()

  await launch(userData)
  await win.getByTestId('recovery-dialog').getByRole('button', { name: 'Discard' }).click()
  await expect(win.getByTestId('recovery-dialog')).toBeHidden()
  await expect(win.getByTestId('tab')).toHaveCount(0)
  expect(entries(userData)).toEqual([])
  await app.close()

  // Unsaved changes, then a normal quit (Don't Save): nothing is offered next time.
  await launch(userData, [f.path])
  await rotate()
  await tick()
  expect(entries(userData)).toHaveLength(1)
  await app.close()
  expect(entries(userData)).toEqual([])
  await launch(userData)
  await win.waitForTimeout(500)
  await expect(win.getByTestId('recovery-dialog')).toHaveCount(0)
})

test('the recovery interval setting is used', async () => {
  const userData = makeTempDir('papertidy-ud-')
  const f = copyOf('simple')
  await launch(userData, [f.path])
  await win.evaluate(() => window.papertidy.settings.update({ recoveryIntervalSec: 5 }))
  await rotate()
  expect(entries(userData)).toEqual([])
  await expect.poll(() => entries(userData), { timeout: 9000 }).toHaveLength(1)
})
