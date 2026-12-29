import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// The attachments panel (M16): list, save, add, remove, undo, and Open: a
// PDF opens in PaperTidy, other files with their default app after asking,
// programs never. The system's "open" is stubbed (nothing launches).

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.getByRole('tab', { name: 'Attachments', exact: true }).click()
  // Record what the app asks the system to open.
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as unknown as { opened: string[] }).opened = opened
    shell.openPath = (p: string) => {
      opened.push(p)
      return Promise.resolve('')
    }
  })
}

const opened = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)

async function nextOpen(paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, ps) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: ps })
  }, paths)
}

const row = (name: string) => win.locator(`[data-testid="attachment"][data-name="${name}"]`)

test('list, save, add (and undo), remove (and undo)', async () => {
  await open('attachments')
  await expect(win.getByTestId('attachment')).toHaveCount(2)
  await expect(row('notes.txt')).toContainText('14 B')
  await expect(row('notes.txt')).toContainText('Attached to the document')

  const dir = makeTempDir('papertidy-e2e-attach-')
  const target = join(dir, 'saved-notes.txt')
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: p })
  }, target)
  await row('notes.txt').getByTestId('attachment-save').click()
  await expect(win.getByText('Saved “saved-notes.txt”')).toBeVisible()
  expect(readFileSync(target, 'utf8')).toBe('Attached notes')

  const file = join(dir, 'hello.txt')
  writeFileSync(file, 'Hello from a file')
  await nextOpen([file])
  await win.getByTestId('attachment-add').click()
  await expect(row('hello.txt')).toBeVisible()
  await expect(win.getByTestId('attachment')).toHaveCount(3)
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('attachment')).toHaveCount(2)

  await row('data.csv').getByTestId('attachment-remove').click()
  await expect(win.getByTestId('attachment')).toHaveCount(1)
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('attachment')).toHaveCount(2)
})

test('open: a PDF in PaperTidy, a text file with its app after asking, never a program', async () => {
  await open('attachments')
  const dir = makeTempDir('papertidy-e2e-attach-')
  const exe = join(dir, 'tool.exe')
  writeFileSync(exe, 'MZ not really a program')
  await nextOpen([fixture('simple').path, exe])
  await win.getByTestId('attachment-add').click()
  await expect(win.getByTestId('attachment')).toHaveCount(4)

  // A text file: asks first; Cancel opens nothing, Open opens a temporary copy.
  await row('notes.txt').getByTestId('attachment-open').click()
  await win.getByTestId('confirm-cancel').click()
  expect(await opened()).toEqual([])
  await row('notes.txt').getByTestId('attachment-open').click()
  await win.getByTestId('confirm-ok').click()
  await expect.poll(opened).toHaveLength(1)
  const [path] = await opened()
  expect(path).toMatch(/papertidy-attachments-.*notes\.txt$/)
  expect(readFileSync(path ?? '', 'utf8')).toBe('Attached notes')

  // A program: refused, nothing opened.
  await row('tool.exe').getByTestId('attachment-open').click()
  await expect(win.getByText('PaperTidy doesn’t open “tool.exe”')).toBeVisible()
  expect(await opened()).toHaveLength(1)

  // A PDF: a new tab in PaperTidy.
  await row('simple.pdf').getByTestId('attachment-open').click()
  await expect(win.getByRole('tab', { name: /simple\.pdf/ })).toBeVisible()
  expect(await opened()).toHaveLength(1)
})
