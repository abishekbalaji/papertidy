import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(itemId)
    const click = item.click as () => void
    click()
  }, id)
}

async function open(name: string, userDataDir?: string): Promise<{ app: ElectronApplication; win: Page }> {
  const app = await launchApp({ args: [fixture(name).path], ...(userDataDir ? { userDataDir } : {}) })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 800 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  return { app, win }
}

/** A pixel from the middle of the page area, read from the viewer canvas. */
async function pagePixel(win: Page): Promise<number[]> {
  return win.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="viewer-canvas"]')
    if (!c) throw new Error('no canvas')
    const d = c.getContext('2d')?.getImageData(Math.floor(c.width / 2), Math.floor(c.height * 0.9), 1, 1).data
    return d ? [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0] : []
  })
}

test('theme: View > Theme switches the UI to dark and back, and persists', async () => {
  const userData = makeTempDir('papertidy-theme-')
  const first = await open('simple', userData)
  try {
    const isDark = () => first.win.evaluate(() => document.documentElement.classList.contains('dark'))
    await clickMenu(first.app, 'view-theme-dark')
    await expect.poll(isDark).toBe(true)
    expect(await first.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark')
    await clickMenu(first.app, 'view-theme-light')
    await expect.poll(isDark).toBe(false)
    await clickMenu(first.app, 'view-theme-dark')
    await expect.poll(isDark).toBe(true)
  } finally {
    await first.app.close()
  }
  const second = await open('simple', userData)
  try {
    await expect
      .poll(() => second.win.evaluate(() => document.documentElement.classList.contains('dark')))
      .toBe(true)
  } finally {
    await second.app.close()
  }
})

test('night reading inverts the page, not the file', async () => {
  const { app, win } = await open('simple')
  try {
    // Lower part of page 1 is blank paper: white by day.
    await expect.poll(() => pagePixel(win)).toEqual([255, 255, 255])
    await win.getByRole('button', { name: 'Night reading' }).click()
    await expect.poll(async () => (await pagePixel(win)).every((v) => v < 40)).toBe(true)
    await clickMenu(app, 'view-night')
    await expect.poll(() => pagePixel(win)).toEqual([255, 255, 255])
  } finally {
    await app.close()
  }
})

test('presentation mode: full screen, one page per screen, keys move, Esc leaves', async () => {
  const { app, win } = await open('outline')
  try {
    const isFullScreen = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFullScreen())
    await win.getByRole('button', { name: 'Presentation mode' }).click()
    const pres = win.getByTestId('presentation')
    await expect(pres).toBeVisible()
    await expect.poll(isFullScreen).toBe(true)
    await expect(pres).toHaveAttribute('data-page', '0')
    await win.keyboard.press('ArrowRight')
    await win.keyboard.press('Space')
    await expect(pres).toHaveAttribute('data-page', '2')
    await win.keyboard.press('ArrowLeft')
    await expect(pres).toHaveAttribute('data-page', '1')
    await pres.click()
    await expect(pres).toHaveAttribute('data-page', '2')
    await win.keyboard.press('Escape')
    await expect(pres).toBeHidden()
    await expect.poll(isFullScreen).toBe(false)
    // The viewer lands where the presentation ended.
    await expect(win.getByTestId('page-indicator')).toHaveText('3 / 6')

    await clickMenu(app, 'view-presentation')
    await expect(pres).toBeVisible()
    await win.keyboard.press('Escape')
    await expect(pres).toBeHidden()
  } finally {
    await app.close()
  }
})

test('remembers the last page, zoom and layout per file across restarts', async () => {
  const userData = makeTempDir('papertidy-viewstate-')
  const first = await open('pages500', userData)
  try {
    const input = first.win.getByTestId('page-input')
    await input.click()
    await input.fill('123')
    await input.press('Enter')
    await first.win.getByTestId('zoom-select').selectOption('1.5')
    await first.win.getByLabel('Two-page spread').click()
    await expect(first.win.getByTestId('page-indicator')).toHaveText(/^12[23] \/ 500$/)
    await first.win.waitForTimeout(1200) // past the save debounce
  } finally {
    await first.app.close()
  }
  const second = await open('pages500', userData)
  try {
    await expect(second.win.getByTestId('page-indicator')).toHaveText(/^12[23] \/ 500$/)
    await expect(second.win.getByTestId('zoom-select')).toHaveValue('current')
    await expect(second.win.getByTestId('zoom-select').locator('option').first()).toHaveText('150%')
    await expect(second.win.getByLabel('Two-page spread')).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await second.app.close()
  }
})
