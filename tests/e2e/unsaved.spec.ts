import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubMessageBox } from './launch'

let app: ElectronApplication
let win: Page

function copyOf(name: string, fileName: string): { path: string; original: Buffer } {
  const path = join(makeTempDir('papertidy-unsaved-'), fileName)
  copyFileSync(fixture(name).path, path)
  return { path, original: readFileSync(path) }
}

async function launch(paths: string[]): Promise<void> {
  app = await launchApp({ args: paths })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('tab')).toHaveCount(paths.length)
  await expect(win.getByTestId('page-indicator')).toBeVisible()
}

test.afterEach(async () => {
  // Some tests close the app themselves.
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

const active = () => win.evaluate(() => window.__papertidyTest?.activeDoc() ?? '')
const edit = (docId: string) => win.evaluate((id) => window.__papertidyTest?.edit(id), docId)

async function rotateActive(): Promise<void> {
  const id = await active()
  const before = (await edit(id))?.version ?? 0
  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(id))?.version).toBe(before + 1)
}

/** Asks main to close the window, as the title-bar X does. */
async function closeWindow(): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close()
  })
}

test('the tab and the window title show unsaved changes', async () => {
  const f = copyOf('simple', 'doc.pdf')
  await launch([f.path])
  await expect(win).toHaveTitle('doc.pdf — PaperTidy')
  await expect(win.getByTestId('tab-dirty')).toHaveCount(0)
  await rotateActive()
  await expect(win.getByTestId('tab-dirty')).toBeVisible()
  await expect(win).toHaveTitle('• doc.pdf — PaperTidy')
  await win.getByTestId('viewer-scroll').click({ position: { x: 5, y: 5 } })
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('tab-dirty')).toHaveCount(0)
  await expect(win).toHaveTitle('doc.pdf — PaperTidy')
})

test('closing an unsaved tab asks: Cancel keeps it, Don’t Save closes it, Save writes then closes', async () => {
  const a = copyOf('simple', 'a.pdf')
  const b = copyOf('simple', 'b.pdf')
  await launch([a.path, b.path])
  await rotateActive() // b.pdf is active (opened last)

  await stubMessageBox(app, 2) // Cancel
  await menu('file-close-tab')
  await expect.poll(async () => (await shownMessages(app)).length).toBe(1)
  expect((await shownMessages(app))[0]).toContain('Do you want to save the changes to “b.pdf”?')
  await expect(win.getByTestId('tab')).toHaveCount(2)

  await stubMessageBox(app, 1) // Don't Save
  // The tab's close button (a mouse target, outside the accessibility tree).
  await win.locator('button[aria-label="Close b.pdf"]').click()
  await expect(win.getByTestId('tab')).toHaveCount(1)
  expect(readFileSync(b.path).equals(b.original)).toBe(true)

  await rotateActive() // a.pdf
  await stubMessageBox(app, 0) // Save
  await menu('file-close-tab')
  await expect(win.getByTestId('tab')).toHaveCount(0)
  expect(readFileSync(a.path).equals(a.original)).toBe(false)
  expect(readFileSync(a.path).subarray(0, a.original.length).equals(a.original)).toBe(true)
})

test('a clean tab closes without asking', async () => {
  const f = copyOf('simple', 'doc.pdf')
  await launch([f.path])
  await stubMessageBox(app, 2)
  await menu('file-close-tab')
  await expect(win.getByTestId('tab')).toHaveCount(0)
  expect(await shownMessages(app)).toEqual([])
})

test('closing the window with unsaved changes: Cancel stays open, Don’t Save closes', async () => {
  const f = copyOf('simple', 'doc.pdf')
  await launch([f.path])
  await rotateActive()
  await stubMessageBox(app, 2)
  await closeWindow()
  await expect.poll(async () => (await shownMessages(app)).length).toBe(1)
  await win.waitForTimeout(300)
  expect(win.isClosed()).toBe(false)
  await expect(win.getByTestId('tab-dirty')).toBeVisible()

  await stubMessageBox(app, 1)
  const exited = app.waitForEvent('close')
  await closeWindow()
  await exited
  expect(readFileSync(f.path).equals(f.original)).toBe(true)
})

test('quitting with two unsaved documents: one prompt, Save All saves both, then the app quits', async () => {
  const a = copyOf('simple', 'a.pdf')
  const b = copyOf('pages500', 'b.pdf')
  await launch([a.path, b.path])
  await rotateActive()
  await win.getByTestId('tab').first().click()
  await rotateActive()

  // Cancel first: one prompt naming both; the app keeps running.
  await stubMessageBox(app, 2)
  await app.evaluate(({ app: electronApp }) => {
    electronApp.quit()
  })
  await expect.poll(async () => (await shownMessages(app)).length).toBe(1)
  const asked = (await shownMessages(app))[0] ?? ''
  expect(asked).toContain('Do you want to save the changes to 2 documents?')
  expect(asked).toContain('a.pdf')
  expect(asked).toContain('b.pdf')
  await win.waitForTimeout(300)
  expect(win.isClosed()).toBe(false)

  await stubMessageBox(app, 0)
  const exited = app.waitForEvent('close')
  await app.evaluate(({ app: electronApp }) => {
    electronApp.quit()
  })
  await exited
  // Main is gone, so read what was recorded by checking the files.
  expect(readFileSync(a.path).equals(a.original)).toBe(false)
  expect(readFileSync(b.path).equals(b.original)).toBe(false)
})

test('quitting with only clean documents doesn’t ask', async () => {
  const f = copyOf('simple', 'doc.pdf')
  await launch([f.path])
  await stubMessageBox(app, 2)
  const exited = app.waitForEvent('close')
  await app.evaluate(({ app: electronApp }) => {
    electronApp.quit()
  })
  await exited
})
