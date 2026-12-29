import { spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page

/** Tests edit copies; fixtures are never written. */
function copyOf(name: string, fileName = 'doc.pdf'): { dir: string; path: string; original: Buffer } {
  const dir = makeTempDir('papertidy-save-')
  const path = join(dir, fileName)
  copyFileSync(fixture(name).path, path)
  return { dir, path, original: readFileSync(path) }
}

async function open(path: string): Promise<string> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  return (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

test.afterEach(async () => {
  await app.close()
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

async function enabled(id: string): Promise<boolean | undefined> {
  return app.evaluate(({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.enabled, id)
}

const edit = (docId: string) => win.evaluate((id) => window.__papertidyTest?.edit(id), docId)

async function rotate(docId: string): Promise<void> {
  const before = (await edit(docId))?.version ?? 0
  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(docId))?.version).toBe(before + 1)
}

let inspectSeq = 0
/** Opens a file's bytes in a scratch engine document and returns its page orientations. */
async function orientations(path: string): Promise<('portrait' | 'landscape')[]> {
  const bytes = [...readFileSync(path)]
  const id = `inspect-${inspectSeq++}`
  return win.evaluate(
    async ({ id, bytes }) => {
      const hooks = window.__papertidyTest
      if (!hooks) throw new Error('no hooks')
      const opened = await hooks.open(id, new Uint8Array(bytes).buffer)
      if (!opened.ok) throw new Error(opened.error.code)
      const sizes = await hooks.pageSizes(id)
      hooks.close(id)
      if (!sizes.ok) throw new Error(sizes.error.code)
      return sizes.value.map((s) => (s.width > s.height ? ('landscape' as const) : ('portrait' as const)))
    },
    { id, bytes }
  )
}

test(
  'Save writes the edit into the same file (incremental, .bak kept) and the document is clean',
  { tag: '@smoke' },
  async () => {
    const f = copyOf('simple')
    const docId = await open(f.path)
    expect(await enabled('file-save')).toBe(false)

    await rotate(docId)
    await expect.poll(() => enabled('file-save')).toBe(true)
    await menu('file-save')
    await expect(win.getByText('Saved doc.pdf')).toBeVisible()
    await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
    await expect.poll(() => enabled('file-save')).toBe(false)

    const first = readFileSync(f.path)
    expect(first.length).toBeGreaterThan(f.original.length)
    expect(first.subarray(0, f.original.length).equals(f.original)).toBe(true) // appended update
    expect(readFileSync(`${f.path}.bak`).equals(f.original)).toBe(true)
    expect(await orientations(f.path)).toEqual(['landscape', 'portrait'])

    // A second save (a full rewrite, D-003) is valid too; .bak now holds the first save.
    await rotate(docId)
    await menu('file-save')
    await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
    await expect.poll(() => readFileSync(`${f.path}.bak`).equals(first)).toBe(true)
    expect(await orientations(f.path)).toEqual(['portrait', 'portrait']) // 180°

    // Undo past the save makes the document unsaved again.
    await win.getByTestId('viewer-scroll').click({ position: { x: 5, y: 5 } })
    await win.keyboard.press('Control+Z')
    await expect.poll(async () => (await edit(docId))?.dirty).toBe(true)
  }
)

test('with "keep .bak" off, no backup is written', async () => {
  const f = copyOf('simple')
  const docId = await open(f.path)
  await win.evaluate(() => window.papertidy.settings.update({ keepBackupOnSave: false }))
  await rotate(docId)
  await menu('file-save')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
  expect(existsSync(`${f.path}.bak`)).toBe(false)
  expect(await orientations(f.path)).toEqual(['landscape', 'portrait'])
})

test('Save As writes a new file and the tab switches to it; the original is untouched', async () => {
  const f = copyOf('simple')
  const docId = await open(f.path)
  await rotate(docId)
  const target = join(f.dir, 'renamed.pdf')
  await stubDialogs(app, { save: target })
  await menu('file-save-as')
  await expect(win.getByText('Saved renamed.pdf')).toBeVisible()
  await expect(win.getByTestId('tab').first()).toContainText('renamed.pdf')
  expect(await edit(docId)).toMatchObject({ dirty: false })
  expect(readFileSync(f.path).equals(f.original)).toBe(true)
  expect(await orientations(target)).toEqual(['landscape', 'portrait'])

  // Later saves go to the new file.
  await rotate(docId)
  await menu('file-save')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
  expect(await orientations(target)).toEqual(['portrait', 'portrait'])
  expect(readFileSync(f.path).equals(f.original)).toBe(true)
})

test('Save a Copy writes the copy; the tab stays on the original, still unsaved', async () => {
  const f = copyOf('simple')
  const docId = await open(f.path)
  await rotate(docId)
  const target = join(f.dir, 'doc copy.pdf')
  await stubDialogs(app, { save: target })
  await menu('file-save-copy')
  await expect(win.getByText('Saved a copy as doc copy.pdf')).toBeVisible()
  await expect(win.getByTestId('tab').first()).toContainText('doc.pdf')
  await expect(win.getByTestId('tab').first()).not.toContainText('copy')
  expect(await edit(docId)).toMatchObject({ dirty: true })
  expect(readFileSync(f.path).equals(f.original)).toBe(true)
  expect(await orientations(target)).toEqual(['landscape', 'portrait'])
})

test('a file locked by another program: a clear error, the file unchanged, the document still unsaved', async () => {
  test.skip(process.platform !== 'win32', 'exclusive file locks are a Windows behaviour')
  const f = copyOf('simple')
  const docId = await open(f.path)
  await rotate(docId)
  let locker: ChildProcess | undefined
  try {
    // Like Acrobat: open the file with no sharing, so nobody can read or replace it.
    locker = spawn('powershell', [
      '-NoProfile',
      '-Command',
      `$f = [System.IO.File]::Open('${f.path.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); Write-Output locked; Start-Sleep -Seconds 60`
    ])
    await new Promise<void>((resolve, reject) => {
      locker?.stdout?.on('data', (d: Buffer) => {
        if (d.toString().includes('locked')) resolve()
      })
      locker?.on('exit', () => {
        reject(new Error('locker exited'))
      })
    })
    await menu('file-save')
    await expect(win.getByText('Couldn’t save doc.pdf')).toBeVisible()
    await expect(win.getByText('in use by another program')).toBeVisible()
    expect(await edit(docId)).toMatchObject({ dirty: true })
  } finally {
    locker?.kill()
  }
  // The killed locker releases its handle a moment later.
  await expect
    .poll(() => {
      try {
        return readFileSync(f.path).equals(f.original)
      } catch {
        return 'still locked'
      }
    })
    .toBe(true)
})
