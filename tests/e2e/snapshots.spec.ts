import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

let app: ElectronApplication
let win: Page

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-snap-'), 'doc.pdf')
  copyFileSync(fixture(name).path, path)
  return path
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
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

const edit = (docId: string) => win.evaluate((id) => window.__papertidyTest?.edit(id), docId)

async function rotate(docId: string): Promise<void> {
  const before = (await edit(docId))?.version ?? 0
  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(docId))?.version).toBe(before + 1)
}

/** The snapshot files of the running app (main's temp folder for this process). */
async function snapshotFiles(): Promise<string[]> {
  const dir = await app.evaluate(({ app: electronApp }) =>
    [electronApp.getPath('temp'), 'papertidy-snapshots', String(process.pid)].join('/')
  )
  return existsSync(dir) ? readdirSync(dir) : []
}

const page0Blank = () => win.locator('[data-testid="page-slot"][data-page="0"] [data-testid="no-text-hint"]')

async function key(combo: string): Promise<void> {
  await win.getByTestId('viewer-scroll').click({ position: { x: 5, y: 5 } })
  await win.keyboard.press(combo)
}

test('a destructive operation can be undone and redone; the history before it is gone', async () => {
  const docId = await open(copyOf('textFeatures'))
  await expect(page0Blank()).toHaveCount(0)
  await rotate(docId)

  const r = await win.evaluate((id) => window.__papertidyTest?.clearPage(id, 0), docId)
  expect(r).toMatchObject({ ok: true, value: { canUndo: true, undoLabel: 'Clear Page', dirty: true } })
  await expect(page0Blank()).toBeVisible()
  expect(await snapshotFiles()).toHaveLength(2)
  // The operation worked on the current state: the rotation is still there.
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  expect((slot?.width ?? 0) > (slot?.height ?? 0)).toBe(true)

  // Changes after the operation undo normally, then the operation itself.
  await rotate(docId)
  expect(await edit(docId)).toMatchObject({ undoLabel: 'Rotate Page' })
  await key('Control+Z')
  await expect.poll(async () => (await edit(docId))?.undoLabel).toBe('Clear Page')
  await key('Control+Z')
  await expect(page0Blank()).toHaveCount(0)
  expect(await edit(docId)).toMatchObject({
    canUndo: false,
    canRedo: true,
    redoLabel: 'Clear Page',
    dirty: true
  })
  const restored = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  expect((restored?.width ?? 0) > (restored?.height ?? 0)).toBe(true) // the rotation from before is kept

  await key('Control+Y')
  await expect(page0Blank()).toBeVisible()
  expect(await edit(docId)).toMatchObject({ canUndo: true, undoLabel: 'Clear Page' })

  // A new change after undoing the operation drops it (and its snapshots).
  await key('Control+Z')
  await expect(page0Blank()).toHaveCount(0)
  await rotate(docId)
  expect(await edit(docId)).toMatchObject({ canRedo: false })
  await expect.poll(snapshotFiles).toEqual([])
})

test('undoing an operation on a saved document makes it clean; Save writes the operation’s result', async () => {
  const path = copyOf('simple')
  const original = readFileSync(path)
  const docId = await open(path)
  await win.evaluate((id) => window.__papertidyTest?.clearPage(id, 0), docId)
  expect(await edit(docId)).toMatchObject({ dirty: true })
  await key('Control+Z')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
  await key('Control+Y')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(true)

  await menu('file-save')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
  expect(readFileSync(path).equals(original)).toBe(false)
  const hits = await win.evaluate(
    async (bytes) => {
      const hooks = window.__papertidyTest
      if (!hooks) return null
      const opened = await hooks.open('inspect', new Uint8Array(bytes).buffer)
      if (!opened.ok) return null
      const r = await hooks.search('inspect', 'Hello', 0, 2)
      hooks.close('inspect')
      return r.ok ? r.value.map((h) => h.page) : null
    },
    [...readFileSync(path)]
  )
  expect(hits).toEqual([]) // page 1's "Hello Folio" is gone from the saved file

  // Undo after saving: back to the original content, which is no longer what's on disk.
  await key('Control+Z')
  await expect(page0Blank()).toHaveCount(0)
  expect(await edit(docId)).toMatchObject({ dirty: true })
})

test('closing the tab deletes its snapshots', async () => {
  const docId = await open(copyOf('simple'))
  await win.evaluate((id) => window.__papertidyTest?.clearPage(id, 0), docId)
  expect(await snapshotFiles()).toHaveLength(2)
  await menu('file-close-tab') // the launcher answers Don't Save
  await expect(win.getByTestId('tab')).toHaveCount(0)
  await expect.poll(snapshotFiles).toEqual([])
})

test('a long operation shows progress and can be cancelled; nothing changes', async () => {
  const docId = await open(copyOf('simple'))
  const version = (await edit(docId))?.version
  await win.evaluate((id) => {
    void window.__papertidyTest?.clearPage(id, 0, 10_000)
  }, docId)
  await expect(win.getByText('Clear Page…')).toBeVisible()
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(win.getByText('Clear Page cancelled. Nothing was changed.')).toBeVisible()
  expect(await edit(docId)).toMatchObject({ version, dirty: false, canUndo: false })
  await expect(page0Blank()).toHaveCount(0)
  await expect.poll(snapshotFiles).toEqual([])
})
