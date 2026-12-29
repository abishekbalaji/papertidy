import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type * as Mupdf from 'mupdf'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubMessageBox } from './launch'

// Applying redactions and sanitizing (M10): the job, the report, and the
// save rules (a new "_redacted" file, rewritten in full, no .bak).

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-e2e-redact-'), fixture(name).file)
  copyFileSync(fixture(name).path, path)
  return path
}

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

/** The next save dialog answers `path`; its title and suggested path are recorded. */
async function stubSave(path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    const g = globalThis as {
      __papertidySaveDialogs?: { title?: string | undefined; defaultPath?: string | undefined }[]
    }
    g.__papertidySaveDialogs ??= []
    dialog.showSaveDialog = (...args: unknown[]) => {
      const opts = args.find((a) => a !== null && typeof a === 'object' && 'defaultPath' in a) as
        Electron.SaveDialogOptions | undefined
      g.__papertidySaveDialogs?.push({ title: opts?.title, defaultPath: opts?.defaultPath })
      return Promise.resolve({ canceled: false, filePath: p })
    }
  }, path)
}
const saveDialogs = () =>
  app.evaluate(() => [
    ...((
      globalThis as {
        __papertidySaveDialogs?: { title?: string | undefined; defaultPath?: string | undefined }[]
      }
    ).__papertidySaveDialogs ?? [])
  ])

async function markSecrets(): Promise<void> {
  await win.evaluate(async (id) => {
    const hits = await window.__papertidyTest?.search(id, 'SECRET-ALPHA-7731', 0, 1)
    const q = hits?.ok ? (hits.value[0]?.quads ?? []) : []
    await window.__papertidyTest?.run(id, {
      kind: 'addRedactions',
      items: [
        { page: 0, quads: q.map((x) => [...x]) },
        { page: 0, rect: [495, 68, 525, 96] },
        { page: 1, rect: [72, 192, 222, 292] }
      ]
    })
  }, doc)
}

async function openFile(path: string): Promise<Mupdf.PDFDocument> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = mupdf.Document.openDocument(readFileSync(path), 'application/pdf').asPDF()
  if (!d) throw new Error('not a PDF')
  return d
}

test('apply: the report verifies; Save suggests name_redacted.pdf, rewrites in full, keeps no .bak; the secrets are gone', async () => {
  const path = copyOf('secrets')
  await open(path)
  await menu('view-redact')
  await markSecrets()
  const panel = win.getByTestId('redact-panel')
  await expect(panel.getByTestId('marks-count')).toHaveText('Marks (3)')
  await panel.getByTestId('marks-label').fill('REDACTED')
  await panel.getByTestId('redact-apply').click()
  const dlg = win.getByTestId('redact-apply-dialog')
  await expect(dlg).toContainText('Apply 3 Redaction Marks')
  await expect(dlg.getByTestId('sanitize-metadata')).toBeChecked()
  await dlg.getByTestId('redact-apply-go').click()

  const report = win.getByTestId('redact-report')
  await expect(report).toBeVisible()
  await expect(report.getByTestId('redact-report-lines')).toContainText('3 marks applied on 2 pages')
  await expect(report.getByTestId('redact-report-lines')).toContainText(
    '1 comment, link or form field under the marks removed'
  )
  await expect(report.getByTestId('redact-report-verify')).toHaveAttribute('data-verified', 'true')
  expect((await win.evaluate((id) => window.__papertidyTest?.edit(id), doc))?.undoLabel).toBe(
    'Apply Redactions'
  )

  const out = join(dirname(path), 'secrets_redacted.pdf')
  await stubSave(out)
  await report.getByTestId('redact-report-save').click()
  await expect.poll(() => existsSync(out)).toBe(true)
  const [d] = await saveDialogs()
  expect(d?.title).toBe('Save Redacted Document')
  expect(d?.defaultPath).toBe(out)
  await expect(win.getByRole('tab', { name: /secrets_redacted\.pdf/ })).toBeVisible()
  // Never a .bak (it would be the unredacted file); the original is untouched.
  expect(readdirSync(dirname(path)).filter((f) => f.endsWith('.bak'))).toEqual([])
  expect(readFileSync(path).equals(readFileSync(fixture('secrets').path))).toBe(true)

  const file = await openFile(out)
  expect(file.countVersions()).toBe(1)
  const text = [0, 1].map((p) => file.loadPage(p).toStructuredText('').asText()).join('\n')
  const raw = Buffer.from(file.saveToBuffer('decompress').asUint8Array())
  for (const s of ['SECRET-ALPHA-7731', 'SECRET-ECHO-6614', 'SECRET-DELTA-3307']) {
    expect(text, s).not.toContain(s)
    expect(raw.includes(s), s).toBe(false)
  }
  expect(text).toContain('This line stays.')

  // Ctrl+S on the redacted document asks for a file again (never incremental onto it).
  await win.evaluate(async (id) => {
    await window.__papertidyTest?.run(id, {
      kind: 'addRedactions',
      items: [{ page: 0, rect: [72, 600, 200, 620] }]
    })
  }, doc)
  await stubSave(out)
  await menu('file-save')
  await expect.poll(async () => (await saveDialogs()).length).toBe(2)
})

test('undoing an apply brings the marks back, and the document saves normally again', async () => {
  await open(copyOf('secrets'))
  await menu('view-redact')
  await markSecrets()
  await win.getByTestId('redact-apply').click()
  await win.getByTestId('redact-apply-go').click()
  await expect(win.getByTestId('redact-report')).toBeVisible()
  await win.getByTestId('redact-report-close').click()
  await expect(win.getByTestId('marks-count')).toHaveText('Marks (0)')
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect(win.getByTestId('marks-count')).toHaveText('Marks (3)')
  // A normal save now: no dialog.
  await stubSave('unused.pdf')
  await menu('file-save')
  await expect
    .poll(async () => (await win.evaluate((id) => window.__papertidyTest?.edit(id), doc))?.dirty)
    .toBe(false)
  expect(await saveDialogs()).toEqual([])
})

test('Sanitize Document: every part, a report, and a saved file without the hidden secrets', async () => {
  const path = copyOf('sanitize')
  await open(path)
  await menu('doc-sanitize')
  const dlg = win.getByTestId('redact-apply-dialog')
  await expect(dlg).toContainText('Sanitize Document')
  for (const k of ['metadata', 'attachments', 'scripts', 'comments', 'hiddenLayers', 'hiddenText'])
    await dlg.getByTestId(`sanitize-${k}`).check()
  await dlg.getByTestId('redact-apply-go').click()
  const report = win.getByTestId('redact-report')
  await expect(report).toContainText('Document Sanitized')
  await expect(report.getByTestId('redact-report-lines')).toContainText('hidden characters removed')
  await expect(report.getByTestId('redact-report-lines')).toContainText('attached file removed')
  const out = join(dirname(path), 'sanitize_redacted.pdf')
  await stubSave(out)
  await report.getByTestId('redact-report-save').click()
  await expect.poll(() => existsSync(out)).toBe(true)
  const raw = Buffer.from((await openFile(out)).saveToBuffer('decompress').asUint8Array())
  for (const s of (fixture('sanitize').secrets ?? [])
    .map((x) => x.text)
    .filter((t) => t !== 'SECRET-FIELD-1112'))
    expect(raw.includes(s), s).toBe(false)
  const text = (await openFile(out)).loadPage(0).toStructuredText('').asText()
  expect(text).toContain('Visible paragraph stays.')
  expect(text).toContain('VISIBLE-ON-DARK')
})

test('a signed document asks before redacting (it rewrites the file); Cancel changes nothing', async () => {
  await open(copyOf('signed'))
  await stubMessageBox(app, 1)
  await menu('view-redact')
  await win.evaluate(async (id) => {
    await window.__papertidyTest?.run(id, {
      kind: 'addRedactions',
      items: [{ page: 0, rect: [72, 60, 300, 120] }]
    })
  }, doc)
  await win.getByTestId('redact-apply').click()
  await win.getByTestId('redact-apply-go').click()
  await expect.poll(async () => (await shownMessages(app)).length).toBe(1)
  expect((await shownMessages(app))[0]).toContain('rewrites the whole file')
  await expect(win.getByTestId('redact-report')).toHaveCount(0)
  await expect(win.getByTestId('marks-count')).toHaveText('Marks (1)')
})
