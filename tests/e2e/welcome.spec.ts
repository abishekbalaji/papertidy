import { copyFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// M19: the welcome screen's thumbnails and pinned files; the UI size.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function start(userDataDir: string, args: string[] = []): Promise<void> {
  app = await launchApp({ userDataDir, args })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId(args.length ? 'page-indicator' : 'welcome')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const thumbs = (userData: string): string[] => {
  try {
    return readdirSync(join(userData, 'thumbnails'))
  } catch {
    return []
  }
}

test('opened files get a thumbnail; pins stay on top across restarts; Clear Recent keeps them', async () => {
  const userData = makeTempDir('papertidy-e2e-welcome-')
  await start(userData, [fixture('simple').path, fixture('organizer').path])
  await expect.poll(() => thumbs(userData).length, { timeout: 15_000 }).toBe(2)
  await app.close()

  await start(userData)
  const recent = win.getByTestId('recent-recent')
  await expect(recent.getByTestId('recent-item')).toHaveCount(2)
  await expect(recent.getByTestId('recent-thumb')).toHaveCount(2)
  const card = recent.locator('li', { hasText: 'simple.pdf' })
  await card.hover()
  await card.getByTestId('recent-pin').click()
  const pinned = win.getByTestId('recent-pinned')
  await expect(pinned.getByTestId('recent-item')).toHaveText(/simple\.pdf/)
  await expect(pinned.getByTestId('recent-pin')).toHaveAttribute('aria-pressed', 'true')
  await expect(win.getByTestId('recent-recent').getByTestId('recent-item')).toHaveCount(1)
  await app.close()

  await start(userData)
  await expect(win.getByTestId('recent-pinned').getByTestId('recent-item')).toHaveText(/simple\.pdf/)
  // Clear Recent: the pin stays, with its thumbnail; the other file and its thumbnail go.
  await menu('file-clear-recent')
  await expect(win.getByTestId('recent-recent')).toHaveCount(0)
  await expect(win.getByTestId('recent-pinned').getByTestId('recent-thumb')).toBeVisible()
  await expect.poll(() => thumbs(userData).length).toBe(1)
  // The pinned card opens its file.
  await win.getByTestId('recent-pinned').getByTestId('recent-item').click()
  await expect(win.getByTestId('page-indicator')).toBeVisible()
})

test('UI size scales the controls, not the pages; it is remembered', async () => {
  const userData = makeTempDir('papertidy-e2e-welcome-')
  await start(userData, [fixture('simple').path])
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  const doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await menu('view-zoom-actual')
  const pageWidth = () => win.evaluate((id) => window.__papertidyTest?.viewer(id)?.pageBoxes[0]?.width, doc)
  await expect.poll(() => win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)).toBe(1)
  const before = await pageWidth()
  const barHeight = async () => (await win.getByTestId('mode-bar').boundingBox())?.height ?? 0
  const barBefore = await barHeight()

  await menu('view-ui-size-125')
  await expect
    .poll(() => win.evaluate(() => getComputedStyle(document.documentElement).fontSize))
    .toBe('20px')
  await expect.poll(barHeight).toBeGreaterThan(barBefore * 1.15)
  expect(await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)).toBe(1)
  expect(await pageWidth()).toBe(before)
  expect(
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('view-ui-size-125')?.checked)
  ).toBe(true)
  await app.close()

  await start(userData)
  expect(await win.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('20px')
  await menu('edit-preferences')
  await expect(win.getByTestId('pref-ui-size')).toHaveValue('1.25')
  await win.getByTestId('pref-ui-size').selectOption('1')
  await win.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(() => win.evaluate(() => getComputedStyle(document.documentElement).fontSize))
    .toBe('16px')
})

test('Make PaperTidy the default PDF app opens the system’s settings for it', async () => {
  await start(makeTempDir('papertidy-e2e-welcome-'))
  await app.evaluate(({ shell }) => {
    const g = globalThis as { __opened?: string[] }
    g.__opened = []
    shell.openExternal = (url: string) => {
      g.__opened?.push(url)
      return Promise.resolve()
    }
  })
  await menu('edit-preferences')
  await win.getByTestId('pref-default-app').click()
  // The installed app is registered, so Settings opens at PaperTidy; a development build isn't.
  const packaged = await app.evaluate(({ app: a }) => a.isPackaged)
  await expect(win.getByTestId('pref-default-app-result')).toContainText(
    packaged ? 'Settings is open at PaperTidy' : 'Default apps'
  )
  expect(await app.evaluate(() => (globalThis as { __opened?: string[] }).__opened)).toEqual([
    packaged ? 'ms-settings:defaultapps?registeredAppUser=PaperTidy' : 'ms-settings:defaultapps'
  ])
})

test('no thumbnail for a password-protected file; saving over a file drops its thumbnail', async () => {
  const userData = makeTempDir('papertidy-e2e-welcome-')
  const dir = makeTempDir('papertidy-e2e-welcome-files-')
  const plain = join(dir, 'plain.pdf')
  copyFileSync(fixture('simple').path, plain)
  await start(userData, [plain])
  await expect.poll(() => thumbs(userData).length, { timeout: 15_000 }).toBe(1)

  // Saving over the file forgets its thumbnail (it may show what was redacted).
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  const doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await menu('doc-rotate-right')
  await expect.poll(() => win.evaluate((id) => window.__papertidyTest?.edit(id).dirty, doc)).toBe(true)
  await menu('file-save')
  await expect.poll(() => thumbs(userData).length).toBe(0)
  await app.close()

  // A file that needs a password: opened, but no thumbnail is kept.
  await start(userData)
  await stubDialogs(app, { open: [fixture('userPassword').path] })
  await win.getByRole('button', { name: 'Open PDF…' }).click()
  await win.getByTestId('password-input').fill(fixture('userPassword').userPassword ?? '')
  await win.getByTestId('password-submit').click()
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForTimeout(3500)
  expect(thumbs(userData)).toEqual([])
})

test('Preferences: the memory for drawn pages changes the cache budget at once', async () => {
  await start(makeTempDir('papertidy-e2e-welcome-'), [fixture('simple').path])
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  const doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  const budget = () => win.evaluate((id) => window.__papertidyTest?.viewer(id)?.cache.budget, doc)
  expect(await budget()).toBe(512 * 1024 * 1024)
  await menu('edit-preferences')
  await win.getByTestId('pref-cache').selectOption('2048')
  await win.getByRole('button', { name: 'Save' }).click()
  await expect.poll(budget).toBe(2048 * 1024 * 1024)
})
