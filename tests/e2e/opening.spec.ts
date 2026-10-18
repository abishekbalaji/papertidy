import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

async function clickMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(`no menu item ${itemId}`)
    // Electron types MenuItem.click as Function; our handlers take no arguments.
    const click = item.click as () => void
    click()
  }, id)
}

async function openViaMenu(app: ElectronApplication, ...names: string[]): Promise<void> {
  await stubDialogs(app, { open: names.map((n) => fixture(n).path) })
  await clickMenu(app, 'file-open')
}

const tabs = (win: Page) => win.getByTestId('tab')
const activeTab = (win: Page) => win.locator('[data-testid="tab"][aria-selected="true"]')

async function canvasInfo(
  win: Page
): Promise<{ width: number; height: number; cssWidth: number; dpr: number }> {
  const canvas = win.getByTestId('page-canvas')
  await expect(canvas).toBeVisible()
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(0)
  return canvas.evaluate((c: HTMLCanvasElement) => ({
    width: c.width,
    height: c.height,
    cssWidth: c.getBoundingClientRect().width,
    dpr: window.devicePixelRatio
  }))
}

test.describe('opening files', () => {
  let app: ElectronApplication
  let win: Page

  test.beforeEach(async () => {
    app = await launchApp()
    win = await app.firstWindow()
    await expect(win.getByTestId('welcome')).toBeVisible()
  })

  test.afterEach(async () => {
    await app.close()
  })

  test('File > Open renders the first page and pages through', async () => {
    await openViaMenu(app, 'simple')
    await expect(tabs(win)).toHaveText(['simple.pdf'])
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 2')
    const c = await canvasInfo(win)
    // Letter at 100 %: 612 pt wide, rendered at devicePixelRatio for crisp text.
    expect(c.width).toBe(Math.ceil(612 * c.dpr - 1e-6))
    expect(Math.round(c.cssWidth)).toBe(612)
    await win.getByRole('button', { name: 'Next page' }).click()
    await expect(win.getByTestId('page-indicator')).toHaveText('2 / 2')
  })

  test('opening several files creates tabs; reopening one switches to it', async () => {
    await openViaMenu(app, 'simple', 'outline')
    await expect(tabs(win)).toHaveText(['simple.pdf', 'outline.pdf'])
    await expect(activeTab(win)).toHaveText('outline.pdf')
    await openViaMenu(app, 'simple')
    await expect(tabs(win)).toHaveCount(2)
    await expect(activeTab(win)).toHaveText('simple.pdf')
  })

  test('encrypted file prompts for a password; a wrong one is rejected', async () => {
    const f = fixture('userPassword')
    await openViaMenu(app, 'userPassword')
    const input = win.getByTestId('password-input')
    await expect(input).toBeVisible()
    await input.fill('not-it')
    await win.getByTestId('password-submit').click()
    await expect(win.getByTestId('password-error')).toHaveText('That password is not correct.')
    await input.fill(f.userPassword ?? '')
    await win.getByTestId('password-submit').click()
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 1')
    await expect(input).toBeHidden()
  })

  test('cancelling the password prompt closes the tab', async () => {
    await openViaMenu(app, 'userPassword')
    await expect(win.getByTestId('password-input')).toBeVisible()
    await win.getByRole('button', { name: 'Cancel' }).click()
    await expect(tabs(win)).toHaveCount(0)
    await expect(win.getByTestId('welcome')).toBeVisible()
  })

  test('corrupted and non-PDF files show a readable error; other tabs keep working', async () => {
    await openViaMenu(app, 'simple')
    await expect(win.getByTestId('page-indicator')).toBeVisible()
    await openViaMenu(app, 'truncated', 'notPdf')
    await expect(tabs(win)).toHaveCount(3)

    await tabs(win).nth(2).click()
    await expect(win.getByTestId('tab-error')).toContainText("isn't a PDF document")
    await tabs(win).nth(1).click()
    // truncated.pdf: either repaired and shown, or a clear "damaged" error.
    const damaged = win.getByTestId('tab-error')
    const shown = win.getByTestId('page-indicator')
    await expect(damaged.or(shown)).toBeVisible()
    if (await damaged.isVisible()) await expect(damaged).toContainText('damaged')

    await tabs(win).nth(0).click()
    await canvasInfo(win)
  })

  test('a crashed engine worker errors only its tab, which can be reopened', async () => {
    await openViaMenu(app, 'simple', 'outline')
    await expect(tabs(win)).toHaveCount(2)
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
    const crashed = await win.evaluate(() => window.__folioTest?.exhaustMemory('doc-2'))
    expect(crashed?.ok).toBe(false)
    await expect(win.getByTestId('tab-error')).toContainText('stopped unexpectedly')

    await tabs(win).nth(0).click()
    await canvasInfo(win)

    await tabs(win).nth(1).click()
    await win.getByRole('button', { name: 'Reopen' }).click()
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
  })

  test('Close Tab (menu) closes the active tab; next/previous tab cycle', async () => {
    await openViaMenu(app, 'simple', 'outline', 'annotated')
    await expect(activeTab(win)).toHaveText('annotated.pdf')
    await clickMenu(app, 'view-next-tab')
    await expect(activeTab(win)).toHaveText('simple.pdf')
    await clickMenu(app, 'view-prev-tab')
    await expect(activeTab(win)).toHaveText('annotated.pdf')
    await clickMenu(app, 'file-close-tab')
    await expect(tabs(win)).toHaveText(['simple.pdf', 'outline.pdf'])
  })

  test('recent files are listed on the welcome screen and in the menu, and reopen', async () => {
    await openViaMenu(app, 'simple')
    await expect(tabs(win)).toHaveCount(1)
    await clickMenu(app, 'file-close-tab')
    await expect(win.getByTestId('recent-item')).toHaveCount(1)
    const menuLabel = await app.evaluate(
      ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('file-recent-0')?.label
    )
    expect(menuLabel).toBe('simple.pdf')
    await win.getByTestId('recent-item').click()
    await expect(tabs(win)).toHaveText(['simple.pdf'])
  })

  test('dropping a non-file object shows a message instead of opening', async () => {
    await win.evaluate(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }))
      document
        .querySelector('main')
        ?.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }))
    })
    await expect(
      win.getByText('Can’t open “note.txt”').or(win.getByText("Can't open “note.txt”"))
    ).toBeVisible()
    await expect(tabs(win)).toHaveCount(0)
  })
})

test('a PDF on the command line opens at startup', async () => {
  const app = await launchApp({ args: [fixture('outline').path] })
  try {
    const win = await app.firstWindow()
    await expect(win.getByTestId('tab')).toHaveText(['outline.pdf'])
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
  } finally {
    await app.close()
  }
})

test('a second launch forwards its file to the running app and exits', async () => {
  const userData = makeTempDir('folio-single-')
  const app = await launchApp({ userDataDir: userData })
  try {
    const win = await app.firstWindow()
    await expect(win.getByTestId('welcome')).toBeVisible()
    const electronPath = createRequire(__filename)('electron') as unknown as string
    const second = spawn(electronPath, ['.', `--user-data-dir=${userData}`, fixture('simple').path], {
      stdio: 'ignore'
    })
    const exitCode = await new Promise<number | null>((resolve) => second.on('exit', resolve))
    expect(exitCode).toBe(0)
    await expect(win.getByTestId('tab')).toHaveText(['simple.pdf'])
    expect(app.windows()).toHaveLength(1)
  } finally {
    await app.close()
  }
})

test('pages render at the screen scale factor (HiDPI)', async () => {
  const app = await launchApp({ args: ['--force-device-scale-factor=2', fixture('simple').path] })
  try {
    const win = await app.firstWindow()
    const c = await canvasInfo(win)
    expect(c.dpr).toBe(2)
    expect([c.width, c.height]).toEqual([1224, 1584])
    expect(Math.round(c.cssWidth)).toBe(612)
  } finally {
    await app.close()
  }
})
