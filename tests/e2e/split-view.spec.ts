import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// M19: tabs reorder by dragging or the keyboard; split view shows two documents.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(names: string[]): Promise<void> {
  app = await launchApp({ args: names.map((n) => fixture(n).path) })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  await expect(win.getByTestId('tab')).toHaveCount(names.length)
  await expect(win.getByTestId('page-indicator').first()).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const tabNames = (): Promise<string[]> =>
  win.getByTestId('tab').evaluateAll((els) => els.map((e) => e.textContent.trim()))

test('drag a tab to a new place; move the active tab with the keyboard commands', async () => {
  await open(['simple', 'organizer', 'outline'])
  expect(await tabNames()).toEqual(['simple.pdf', 'organizer.pdf', 'outline.pdf'])
  const tabs = win.getByTestId('tab')
  // simple.pdf onto the right half of outline.pdf: last.
  const target = await tabs.nth(2).boundingBox()
  if (!target) throw new Error('no tab')
  await tabs.nth(0).dragTo(tabs.nth(2), { targetPosition: { x: target.width - 4, y: target.height / 2 } })
  expect(await tabNames()).toEqual(['organizer.pdf', 'outline.pdf', 'simple.pdf'])

  // Move Tab Left/Right act on the active tab.
  await tabs.nth(0).click()
  await menu('view-move-tab-right')
  expect(await tabNames()).toEqual(['outline.pdf', 'organizer.pdf', 'simple.pdf'])
  await menu('view-move-tab-left')
  await menu('view-move-tab-left')
  expect(await tabNames()).toEqual(['organizer.pdf', 'outline.pdf', 'simple.pdf'])
  expect(
    await app.evaluate(
      ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('view-move-tab-right')?.accelerator
    )
  ).toBe('CmdOrCtrl+Shift+PageDown')
})

test('split view: two documents; a click picks the active one; tools and find follow it; closing ends it', async () => {
  await open(['simple', 'organizer'])
  const [first, second] = await win
    .getByTestId('tab')
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['docId'] ?? ''))
  await win.getByTestId('tab').nth(0).click()
  await menu('view-split')
  const panes = win.getByTestId('split-pane')
  await expect(panes).toHaveCount(2)
  await expect(panes.nth(0)).toHaveAttribute('data-doc-id', first ?? '')
  await expect(panes.nth(1)).toHaveAttribute('data-doc-id', second ?? '')
  await expect(panes.nth(0)).toHaveAttribute('data-active', 'true')
  // Only the active pane has the mode bar.
  await expect(win.getByTestId('mode-bar')).toHaveCount(1)
  await expect(panes.nth(0).getByTestId('mode-bar')).toBeVisible()

  // A click in the right pane makes it the active document.
  await panes
    .nth(1)
    .getByTestId('viewer-scroll')
    .click({ position: { x: 20, y: 20 } })
  await expect(panes.nth(1)).toHaveAttribute('data-active', 'true')
  expect(await win.evaluate(() => window.__papertidyTest?.activeDoc())).toBe(second)
  await expect(win.getByTestId('tab').nth(1)).toHaveAttribute('aria-selected', 'true')

  // Find and the Comment mode act on it.
  await menu('edit-find')
  await expect(panes.nth(1).getByTestId('find-bar')).toBeVisible()
  await expect(panes.nth(0).getByTestId('find-bar')).toHaveCount(0)
  await panes.nth(1).getByTestId('mode-comment').click()
  await expect(panes.nth(1).getByTestId('comment-toolbar')).toBeVisible()
  await expect(panes.nth(0).getByTestId('comment-toolbar')).toHaveCount(0)

  // The divider resizes from the keyboard.
  const divider = win.getByTestId('split-divider')
  await divider.focus()
  await win.keyboard.press('ArrowRight')
  await expect(divider).toHaveAttribute('aria-valuenow', '52')

  // Closing either document ends the split.
  await menu('file-close-tab')
  await expect(panes).toHaveCount(0)
  await expect(win.getByTestId('tab')).toHaveCount(1)
})

test('split view needs two documents', async () => {
  await open(['simple'])
  await menu('view-split')
  await expect(win.getByText('Open a second document')).toBeVisible()
  await expect(win.getByTestId('split-pane')).toHaveCount(0)
})
