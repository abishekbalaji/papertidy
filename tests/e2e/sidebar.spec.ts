import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

async function openApp(name: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchApp({ args: [fixture(name).path] })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 800 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  return { app, win }
}

const indicator = (win: Page) => win.getByTestId('page-indicator')

test('thumbnails render lazily, highlight the current page and jump on click', async () => {
  const { app, win } = await openApp('outline')
  try {
    const thumbs = win.getByTestId('thumbnail')
    await expect(thumbs.first()).toBeVisible()
    await expect(thumbs.first().locator('canvas')).toHaveAttribute('data-drawn', 'true')
    await expect(thumbs.first()).toHaveAttribute('aria-current', 'page')
    await win.locator('[data-testid="thumbnail"][data-page="3"]').click()
    await expect(indicator(win)).toHaveText('4 / 6')
    await expect(win.locator('[data-testid="thumbnail"][data-page="3"]')).toHaveAttribute(
      'aria-current',
      'page'
    )
    // A thumbnail click is a big move: Back returns.
    await win.getByRole('button', { name: 'Previous view' }).click()
    await expect(indicator(win)).toHaveText('1 / 6')
  } finally {
    await app.close()
  }
})

test('1500 pages: thumbnails are virtualized and follow the reader', async () => {
  const { app, win } = await openApp('pages1500')
  try {
    await expect(win.getByTestId('thumbnail').first()).toBeVisible()
    expect(await win.getByTestId('thumbnail').count()).toBeLessThan(30)
    const input = win.getByTestId('page-input')
    await input.click()
    await input.fill('700')
    await input.press('Enter')
    const current = win.locator('[data-testid="thumbnail"][data-page="699"]')
    await expect(current).toBeVisible()
    await expect(current).toHaveAttribute('aria-current', 'page')
    await expect(current.locator('canvas')).toHaveAttribute('data-drawn', 'true', { timeout: 10_000 })
  } finally {
    await app.close()
  }
})

test('outline: expand, click to jump; documents without one say so', async () => {
  const { app, win } = await openApp('outline')
  try {
    await win.getByRole('tab', { name: 'Bookmarks' }).click()
    const items = win.getByTestId('outline-item')
    await expect(items).toHaveText(['Part One', 'Part Two'])
    await win.getByRole('button', { name: 'Expand Part One' }).click()
    await expect(items).toHaveText(['Part One', 'Chapter 2', 'Chapter 3', 'Part Two'])
    await items.filter({ hasText: 'Chapter 3' }).click()
    await expect(indicator(win)).toHaveText('3 / 6')
    await items.filter({ hasText: 'Part Two' }).click()
    await expect(indicator(win)).toHaveText('4 / 6')
  } finally {
    await app.close()
  }
  const simple = await openApp('simple')
  try {
    await simple.win.getByRole('tab', { name: 'Bookmarks' }).click()
    await expect(simple.win.getByText('This document has no bookmarks.')).toBeVisible()
  } finally {
    await simple.app.close()
  }
})

test('sidebar toggles (button and F4 menu item) and resizes', async () => {
  const { app, win } = await openApp('simple')
  try {
    const sidebar = win.getByTestId('sidebar')
    await expect(sidebar).toBeVisible()
    await win.getByRole('button', { name: 'Toggle sidebar' }).click()
    await expect(sidebar).toBeHidden()
    await app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById('view-toggle-sidebar')
      const click = item?.click as (() => void) | undefined
      click?.()
    })
    await expect(sidebar).toBeVisible()

    const before = (await sidebar.boundingBox())?.width ?? 0
    const handle = await win.getByTestId('sidebar-resizer').boundingBox()
    if (!handle) throw new Error('no resizer')
    await win.mouse.move(handle.x + handle.width / 2, handle.y + 200)
    await win.mouse.down()
    await win.mouse.move(handle.x + 120, handle.y + 200, { steps: 5 })
    await win.mouse.up()
    await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThan(before + 100)
  } finally {
    await app.close()
  }
})
