import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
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

const count = () => win.getByTestId('find-count')
const input = () => win.getByTestId('find-input')

test('find: count, next/previous, highlights, selection, Escape', async () => {
  await open('textFeatures')
  await menu('edit-find')
  await expect(input()).toBeFocused()
  await input().fill('column')
  await expect(count()).toHaveText('1 of 10')
  await expect(win.getByTestId('page-indicator')).toHaveText('2 / 5')
  await expect(win.locator('[data-testid="search-highlights"] polygon')).toHaveCount(10)
  await expect(win.locator('[data-testid="search-highlights"] polygon[data-current="true"]')).toHaveCount(1)

  await input().press('Enter')
  await expect(count()).toHaveText('2 of 10')
  await input().press('Shift+Enter')
  await expect(count()).toHaveText('1 of 10')
  await menu('edit-find-next')
  await expect(count()).toHaveText('2 of 10')
  await menu('edit-find-prev')
  await menu('edit-find-prev')
  await expect(count()).toHaveText('10 of 10') // wraps

  // The current match is the selection: copying gives the matched text.
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+C')
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('column')

  await input().focus()
  await input().press('Escape')
  await expect(win.getByTestId('find-bar')).toBeHidden()
  await expect(win.getByTestId('search-highlights')).toHaveCount(0)
})

test('the current match is orange only: the selection isn’t painted over it until Find closes', async () => {
  await open('textFeatures')
  const selected = win.getByTestId('selection-overlay')
  const current = win.locator('[data-testid="search-highlights"] polygon[data-current="true"]')
  await menu('edit-find')
  await input().fill('column')
  await expect(count()).toHaveText('1 of 10')
  await expect(current).toHaveCount(1)
  await expect(selected).toHaveCount(0)
  await input().press('Enter')
  await expect(count()).toHaveText('2 of 10')
  await expect(selected).toHaveCount(0)

  // Other text selected while Find is open shows as usual.
  await win.getByTestId('viewer-scroll').focus()
  await menu('edit-select-all')
  await expect(selected.first()).toBeVisible()
  await expect(current).toHaveCount(1)

  // Closing Find leaves the match selected, and now it shows.
  await input().focus()
  await input().press('Enter')
  await expect(count()).toHaveText('3 of 10')
  await expect(selected).toHaveCount(0)
  await input().press('Escape')
  await expect(win.getByTestId('search-highlights')).toHaveCount(0)
  await expect(selected).toHaveCount(1)
})

test('match case and whole words', async () => {
  await open('textFeatures')
  await menu('edit-find')
  await input().fill('Column')
  await expect(count()).toHaveText('1 of 10')
  await win.getByTestId('find-case').click()
  await expect(count()).toHaveText('No matches')
  await win.getByTestId('find-case').click()
  await input().fill('colum')
  await expect(count()).toHaveText('1 of 10')
  await win.getByTestId('find-word').click()
  await expect(count()).toHaveText('No matches')
})

test('finds words split by an end-of-line hyphen', async () => {
  await open('textFeatures')
  await menu('edit-find')
  await input().fill('hyphenated')
  await expect(count()).toHaveText('1 of 1')
  // Highlighted on both lines it spans.
  await expect(win.locator('[data-testid="search-highlights"] polygon')).toHaveCount(2)
})

test('1500 pages: results stream in, renders stay responsive, a new query cancels', async () => {
  test.setTimeout(90_000)
  await open('pages1500')
  // Start from page 500: the first match shown is at or after it.
  const pageInput = win.getByTestId('page-input')
  await pageInput.click()
  await pageInput.fill('500')
  await pageInput.press('Enter')
  await expect(win.getByTestId('page-indicator')).toHaveText('500 / 1500')
  const doc = (await win.getByTestId('tab').first().getAttribute('data-doc-id')) ?? ''

  await menu('edit-find')
  await input().fill('ledger')
  // Results appear while the search is still running.
  await expect(win.getByTestId('find-progress')).toBeVisible()
  await expect(count()).toHaveText(/^1 of \d+…$/)
  const page = Number((await win.getByTestId('page-indicator').textContent())?.split(' / ')[0])
  expect(page).toBeGreaterThanOrEqual(500)

  // While it runs, page renders still come back quickly.
  const latencies = await win.evaluate(async (id) => {
    const out: number[] = []
    for (let i = 0; i < 15; i++) {
      const t = performance.now()
      await window.__papertidyTest?.render(id, (i * 37) % 1500, 2)
      out.push(performance.now() - t)
      await new Promise((r) => setTimeout(r, 40))
    }
    return out.sort((a, b) => a - b)
  }, doc)
  console.log('[M2] render latency during search (ms):', latencies.map(Math.round).join(' '))
  expect(latencies[Math.floor(latencies.length * 0.95)]).toBeLessThan(100)

  // A new query replaces the running one.
  await input().fill('harbor')
  await expect(count()).toHaveText(/^1 of \d+(…)?$/, { timeout: 30_000 })
  await expect(win.getByTestId('find-progress')).toBeHidden({ timeout: 60_000 })
  await expect(count()).toHaveText(/^1 of \d+$/)
  const final = Number((await count().textContent())?.split(' of ')[1])
  expect(final).toBeGreaterThan(0)
  expect(final).toBeLessThan(20_000) // "harbor" hits, not "ledger" ones
})

test('search panel lists results by page with snippets; clicking jumps, Back returns', async () => {
  await open('textFeatures')
  await win.getByRole('tab', { name: 'Search' }).click()
  const panelInput = win.getByTestId('search-panel-input')
  await panelInput.fill('column line')
  await expect(win.getByTestId('search-panel-summary')).toHaveText('10 results')
  await expect(win.getByTestId('search-panel').getByText('Page 2', { exact: true })).toBeVisible()
  const results = win.getByTestId('search-result')
  await expect(results).toHaveCount(10)
  await expect(results.nth(9)).toContainText('Right column line 5')

  await win.getByRole('button', { name: 'First page' }).click()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 5')
  await results.nth(9).click()
  await expect(win.getByTestId('page-indicator')).toHaveText('2 / 5')
  await expect(results.nth(9)).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('[data-testid="search-highlights"] polygon[data-current="true"]')).toHaveCount(1)

  await win.getByRole('button', { name: 'Previous view' }).click()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 5')

  // Closing the find bar keeps panel results while the Search tab is open.
  await menu('edit-find')
  await input().press('Escape')
  await expect(results).toHaveCount(10)
})

test('search panel stays light with ~100k results (virtualized)', async () => {
  test.setTimeout(90_000)
  await open('pages1500')
  await win.getByRole('tab', { name: 'Search' }).click()
  await win.getByTestId('search-panel-input').fill('ledger')
  await expect(win.getByTestId('search-panel-summary')).toHaveText(/^\d+ results$/, { timeout: 60_000 })
  const n = Number((await win.getByTestId('search-panel-summary').textContent())?.split(' ')[0])
  expect(n).toBeGreaterThan(50_000)
  expect(await win.getByTestId('search-result').count()).toBeLessThan(60)
})
