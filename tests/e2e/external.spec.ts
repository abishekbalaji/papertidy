import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubMessageBox } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-ext-'), 'doc.pdf')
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

/** Another program replaces the file: here, with a five-page fixture. */
function replaceExternally(path: string): void {
  writeFileSync(path, readFileSync(fixture('textFeatures').path))
}

test('a file changed by another program offers Reload; reloading shows the new content', async () => {
  const path = copyOf('simple')
  await open(path)
  await expect(win.getByTestId('page-indicator')).toContainText('/ 2')
  replaceExternally(path)
  await expect(win.getByText('doc.pdf was changed by another program')).toBeVisible({ timeout: 8000 })
  await win.getByRole('button', { name: 'Reload' }).click()
  await expect(win.getByTestId('page-indicator')).toContainText('/ 5')
  await expect(win.getByText('Reloaded doc.pdf')).toBeVisible()
})

test('PaperTidy’s own saves are not reported as outside changes', async () => {
  const path = copyOf('simple')
  const docId = await open(path)
  await rotate(docId)
  await menu('file-save')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
  await win.waitForTimeout(4500) // longer than the 3 s check
  await expect(win.getByText('changed by another program')).toHaveCount(0)
})

test('with unsaved changes it asks first: Keep keeps them, Reload discards them', async () => {
  const path = copyOf('simple')
  const docId = await open(path)
  await rotate(docId)

  await stubMessageBox(app, 1) // Keep PaperTidy's version
  replaceExternally(path)
  await expect
    .poll(async () => (await shownMessages(app)).join('\n'), { timeout: 8000 })
    .toContain('“doc.pdf” was changed by another program')
  await win.waitForTimeout(300)
  expect(await edit(docId)).toMatchObject({ dirty: true })
  await expect(win.getByTestId('page-indicator')).toContainText('/ 2')

  await stubMessageBox(app, 0) // Reload
  writeFileSync(path, readFileSync(fixture('pages500').path))
  await expect(win.getByTestId('page-indicator')).toContainText('/ 500', { timeout: 8000 })
  expect(await edit(docId)).toMatchObject({ dirty: false, canUndo: false })
})

test('a deleted file is reported; Save writes it back', async () => {
  const path = copyOf('simple')
  const docId = await open(path)
  rmSync(path)
  await expect(win.getByText('doc.pdf was moved or deleted')).toBeVisible({ timeout: 8000 })
  await rotate(docId)
  await menu('file-save')
  await expect.poll(async () => (await edit(docId))?.dirty).toBe(false)
  expect(readFileSync(path).length).toBeGreaterThan(0)
})
