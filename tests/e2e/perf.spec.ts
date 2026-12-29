import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// M19 performance pass: startup, open, scroll and search on the 1500-page
// and huge-image fixtures. Run with PAPERTIDY_PERF=1 (timings depend on the
// machine, so it is not part of the normal suite). Writes perf-results.json
// beside the test results and checks the budgets in DECISIONS D-042.

test.skip(process.env['PAPERTIDY_PERF'] !== '1', 'set PAPERTIDY_PERF=1 to measure')

const BUDGET = {
  startupMs: 1500,
  firstPageMs: 1000,
  longestTaskWhileScrollingMs: 200,
  search1500Ms: 10_000
}

let app: ElectronApplication
let win: Page
const results: Record<string, number> = {}

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

test.afterAll(() => {
  const out = join(__dirname, '..', '..', 'test-results', 'perf-results.json')
  writeFileSync(out, JSON.stringify({ ...results, at: new Date().toISOString() }, null, 2))
  console.log('[M19 perf]', JSON.stringify(results))
})

/** Starts watching the renderer's main thread for long tasks. */
const watchLongTasks = (): Promise<void> =>
  win.evaluate(() => {
    const g = globalThis as { __long?: number[] }
    g.__long = []
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) g.__long?.push(e.duration)
    }).observe({ type: 'longtask', buffered: false })
  })
const longTasks = (): Promise<number[]> =>
  win.evaluate(() => (globalThis as { __long?: number[] }).__long ?? [])

/** Opens `name` from the welcome screen; ms until its first page has been drawn. */
async function openTimed(name: string): Promise<{ ms: number; doc: string }> {
  await stubDialogs(app, { open: [fixture(name).path] })
  const t0 = await win.evaluate(() => performance.now())
  await win.getByRole('button', { name: 'Open PDF…' }).click()
  await win.waitForFunction(
    () => {
      const id = window.__papertidyTest?.activeDoc()
      const v = id ? window.__papertidyTest?.viewer(id) : undefined
      return v != null && v.cache.entries > 0
    },
    undefined,
    { polling: 'raf', timeout: 30_000 }
  )
  const ms = (await win.evaluate(() => performance.now())) - t0
  return { ms, doc: (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? '' }
}

test('startup, and opening the 1500-page file', async () => {
  const t = Date.now()
  app = await launchApp({ userDataDir: makeTempDir('papertidy-perf-') })
  win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  results['startupMs'] = Date.now() - t
  // The renderer's own share: navigation start to the welcome screen.
  results['rendererReadyMs'] = Math.round(await win.evaluate(() => performance.now()))
  await win.setViewportSize({ width: 1300, height: 900 })
  await watchLongTasks()
  const { ms } = await openTimed('pages1500')
  results['open1500FirstPageMs'] = Math.round(ms)
  results['open1500LongestTaskMs'] = Math.round(Math.max(0, ...(await longTasks())))
  expect(results['startupMs']).toBeLessThan(BUDGET.startupMs)
  expect(ms).toBeLessThan(BUDGET.firstPageMs)
})

test('scrolling the 1500-page file end to end keeps the main thread free', async () => {
  test.setTimeout(120_000)
  app = await launchApp({ userDataDir: makeTempDir('papertidy-perf-') })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('welcome')).toBeVisible()
  const { doc } = await openTimed('pages1500')
  await watchLongTasks()
  // 300 steps over the whole document, one per frame, as a fast fling would.
  const frames = await win.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-testid="viewer-scroll"]')
    if (!el) return []
    const steps = 300
    const gaps: number[] = []
    let last = performance.now()
    for (let i = 1; i <= steps; i++) {
      el.scrollTop = ((el.scrollHeight - el.clientHeight) * i) / steps
      await new Promise((r) => requestAnimationFrame(r))
      const now = performance.now()
      gaps.push(now - last)
      last = now
    }
    return gaps
  })
  // Then wait for the last page to be drawn.
  await win.waitForFunction((id) => (window.__papertidyTest?.viewer(id)?.page ?? 0) >= 1499, doc)
  const sorted = [...frames].sort((a, b) => a - b)
  results['scrollFrameP50Ms'] = Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0)
  results['scrollFrameP95Ms'] = Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0)
  results['scrollLongestFrameMs'] = Math.round(sorted.at(-1) ?? 0)
  const long = await longTasks()
  results['scrollLongTasks'] = long.length
  results['scrollLongestTaskMs'] = Math.round(Math.max(0, ...long))
  expect(results['scrollLongestTaskMs']).toBeLessThan(BUDGET.longestTaskWhileScrollingMs)
})

test('searching all 1500 pages', async () => {
  test.setTimeout(120_000)
  app = await launchApp({ userDataDir: makeTempDir('papertidy-perf-') })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('welcome')).toBeVisible()
  await openTimed('pages1500')
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('edit-find')?.click as () => void)()
  })
  await watchLongTasks()
  const t0 = Date.now()
  await win.getByTestId('find-input').fill('harbor')
  await expect(win.getByTestId('find-progress')).toBeVisible()
  await expect(win.getByTestId('find-progress')).toBeHidden({ timeout: 60_000 })
  results['search1500Ms'] = Date.now() - t0
  results['searchLongestTaskMs'] = Math.round(Math.max(0, ...(await longTasks())))
  expect(results['search1500Ms']).toBeLessThan(BUDGET.search1500Ms)
})

test('opening and scrolling the huge-image file', async () => {
  test.setTimeout(120_000)
  app = await launchApp({ userDataDir: makeTempDir('papertidy-perf-') })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('welcome')).toBeVisible()
  await watchLongTasks()
  const { ms, doc } = await openTimed('hugeImages')
  results['hugeFirstPageMs'] = Math.round(ms)
  const pages = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.pageBoxes.length, doc)) ?? 1
  await win.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-testid="viewer-scroll"]')
    if (!el) return
    for (let i = 1; i <= 60; i++) {
      el.scrollTop = ((el.scrollHeight - el.clientHeight) * i) / 60
      await new Promise((r) => requestAnimationFrame(r))
    }
  })
  await win.waitForFunction(([id, last]) => (window.__papertidyTest?.viewer(id)?.page ?? 0) >= last, [
    doc,
    pages - 1
  ] as const)
  results['hugeLongestTaskMs'] = Math.round(Math.max(0, ...(await longTasks())))
  expect(ms).toBeLessThan(BUDGET.firstPageMs * 3)
  expect(results['hugeLongestTaskMs']).toBeLessThan(BUDGET.longestTaskWhileScrollingMs)
})
