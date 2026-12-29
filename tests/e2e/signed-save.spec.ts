import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { verifySignatures } from '../../src/engine/signing/verify-signatures'
import type { EditCommand } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubDialogs, stubMessageBox } from './launch'

// Keeping signatures valid (M9): a signed document always saves
// incrementally and reopens from what was written; changes that would
// invalidate its signatures ask first.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-e2e-signed-'), fixture(name).file)
  copyFileSync(fixture(name).path, path)
  return path
}

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await expect(win.getByTestId('signature-bar')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const run = (cmd: EditCommand) =>
  win.evaluate(([id, c]) => window.__papertidyTest?.run(id, c), [doc, cmd] as const)
const state = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

const note = (y: number): EditCommand => ({
  kind: 'addAnnotations',
  items: [
    {
      page: 0,
      spec: {
        type: 'Text',
        at: [400, y],
        icon: 'Note',
        author: 'T',
        color: [1, 0.8, 0],
        opacity: 1,
        contents: 'n'
      }
    }
  ]
})

async function verify(path: string): Promise<Awaited<ReturnType<typeof verifySignatures>>> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
  if (!existsSync(path)) return []
  return (await verifySignatures(new Uint8Array(readFileSync(path)), [])).filter((f) => f.signed)
}

test('comments on a signed file: no question; each save appends and keeps the signature valid', async () => {
  const path = copyOf('signed')
  const original = readFileSync(path)
  await open(path)
  expect((await run(note(100)))?.ok).toBe(true)
  await menu('file-save')
  await expect.poll(async () => (await state())?.dirty).toBe(false)
  const first = readFileSync(path)
  expect(first.length).toBeGreaterThan(original.length)
  expect(first.subarray(0, original.length).equals(original)).toBe(true)
  // Reopened from the saved file (just after it counts as saved): undo starts over.
  await expect.poll(async () => (await state())?.canUndo).toBe(false)
  // A second save in the same session appends again (not a rewrite).
  expect((await run(note(140)))?.ok).toBe(true)
  await menu('file-save')
  await expect.poll(() => readFileSync(path).length).toBeGreaterThan(first.length)
  expect(readFileSync(path).subarray(0, first.length).equals(first)).toBe(true)
  const [f] = await verify(path)
  expect(f?.signed).toMatchObject({ integrity: 'intact', changes: ['annotations'] })
  expect(await shownMessages(app)).toEqual([])
  await win.getByTestId('signature-bar-open').click()
  await expect(win.getByTestId('signature-card')).toContainText('comments or markup (allowed)')
})

test('rotating a page of a signed file asks first; Cancel changes nothing; the answer holds for the session', async () => {
  await open(copyOf('signed'))
  await stubMessageBox(app, 1)
  const r = await run({ kind: 'rotatePage', page: 0, delta: 90 })
  expect(r?.ok).toBe(false)
  expect((await state())?.dirty).toBe(false)
  const [m] = await shownMessages(app)
  expect(m).toContain('is signed. Rotating pages will invalidate its digital signature.')
  expect(m).toContain('pages changed after signing')
  await stubMessageBox(app, 0)
  expect((await run({ kind: 'rotatePage', page: 0, delta: 90 }))?.ok).toBe(true)
  expect((await run({ kind: 'rotatePage', page: 1, delta: 90 }))?.ok).toBe(true)
  expect((await shownMessages(app)).length).toBe(2)
})

test('an operation that rewrites the file asks first, saying the signatures will stop verifying', async () => {
  await open(copyOf('signed'))
  await stubMessageBox(app, 1)
  const r = await win.evaluate((id) => window.__papertidyTest?.clearPage(id, 1), doc)
  expect(r?.ok).toBe(false)
  expect((await shownMessages(app))[0]).toContain('rewrites the whole file')
  expect((await state())?.dirty).toBe(false)
})

test('Save As of a signed file keeps its bytes; Save a Copy too, and the tab keeps its unsaved changes', async () => {
  const path = copyOf('signed')
  const original = readFileSync(path)
  await open(path)
  expect((await run(note(100)))?.ok).toBe(true)
  const copy = join(makeTempDir('papertidy-e2e-signed-'), 'copy.pdf')
  await stubDialogs(app, { save: copy })
  await menu('file-save-copy')
  await expect.poll(async () => (await verify(copy))[0]?.signed?.integrity ?? null).toBe('intact')
  expect(readFileSync(copy).subarray(0, original.length).equals(original)).toBe(true)
  expect((await state())?.dirty).toBe(true)

  const other = join(makeTempDir('papertidy-e2e-signed-'), 'renamed.pdf')
  await stubDialogs(app, { save: other })
  await menu('file-save-as')
  await expect(win.getByRole('tab', { name: /renamed\.pdf/ })).toBeVisible()
  await expect.poll(async () => (await verify(other))[0]?.signed?.integrity ?? null).toBe('intact')
  expect(readFileSync(other).subarray(0, original.length).equals(original)).toBe(true)
  expect((await state())?.dirty).toBe(false)
  // The original file is untouched.
  expect(readFileSync(path).equals(original)).toBe(true)
})
