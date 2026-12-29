import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { EditCommand } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

const run = (cmd: EditCommand) =>
  win.evaluate(async ([id, c]) => (await window.__papertidyTest?.run(id, c))?.ok, [doc, cmd] as const)

test('page operations update the viewer, the outline and the page count, and undo', async () => {
  await open('organizer')
  await win.getByRole('tab', { name: 'Bookmarks' }).click()
  const outline = win.getByTestId('outline')
  await expect(outline).toContainText('Part B')

  expect(await run({ kind: 'deletePages', pages: [3] })).toBe(true)
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 5')
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)).toBe('Delete Page')
  // "Part B" pointed at the deleted page: it stays (it has children), without a target.
  await expect(outline).toContainText('Part B')

  expect(await run({ kind: 'movePages', pages: [4], to: 0 })).toBe(true)
  const sizes = () =>
    win.evaluate(async (id) => {
      const r = await window.__papertidyTest?.pageSizes(id)
      return r?.ok ? r.value.length : -1
    }, doc)
  expect(await sizes()).toBe(5)

  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).canUndo, doc)).toBe(false)
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(false)
})

test('the reader stays on the same page when pages before it move or go', async () => {
  await open('pages500')
  await win.getByTestId('page-input').fill('200')
  await win.getByTestId('page-input').press('Enter')
  await expect(win.getByTestId('page-indicator')).toHaveText('200 / 500')
  expect(await run({ kind: 'deletePages', pages: [0, 1, 2] })).toBe(true)
  await expect(win.getByTestId('page-indicator')).toHaveText('197 / 497')
  expect(await run({ kind: 'movePages', pages: [196], to: 0 })).toBe(true)
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 497')
  const first = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.search(id, 'Page 200 of 500', 0, 1)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(first).toBe(1)
})
