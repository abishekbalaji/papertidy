import { spawn } from 'node:child_process'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { appCommand, launchApp, makeTempDir, stubDialogs } from './launch'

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

/**
 * Waits until the active tab's first visible page has its sharp render, and
 * returns it with the page's on-screen size in device pixels.
 */
async function rendered(
  win: Page
): Promise<{ page: number; boxWidth: number; bitmapWidth: number; dpr: number }> {
  const docId = await activeTab(win).getAttribute('data-doc-id')
  if (!docId) throw new Error('no active tab')
  await expect
    .poll(() => win.evaluate((id) => window.__papertidyTest?.viewer(id)?.sharp[0]?.bitmap?.width ?? 0, docId))
    .toBeGreaterThan(0)
  return win.evaluate((id) => {
    const v = window.__papertidyTest?.viewer(id)
    const s = v?.sharp[0]
    if (!v || !s?.bitmap) throw new Error('not rendered')
    return { page: s.page, boxWidth: s.boxWidth, bitmapWidth: s.bitmap.width, dpr: v.dpr }
  }, docId)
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
    // Crisp: the page bitmap maps 1:1 onto device pixels.
    const r = await rendered(win)
    expect(Math.abs(r.bitmapWidth - r.boxWidth)).toBeLessThanOrEqual(1)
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
    await rendered(win)
  })

  test('a crashed engine worker errors only its tab, which can be reopened', async () => {
    await openViaMenu(app, 'simple', 'outline')
    await expect(tabs(win)).toHaveCount(2)
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
    const crashed = await win.evaluate(() => window.__papertidyTest?.exhaustMemory('doc-2'))
    expect(crashed?.ok).toBe(false)
    await expect(win.getByTestId('tab-error')).toContainText('stopped unexpectedly')

    await tabs(win).nth(0).click()
    await rendered(win)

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

test('a PDF on the command line opens at startup', { tag: '@smoke' }, async () => {
  const app = await launchApp({ args: [fixture('outline').path] })
  try {
    const win = await app.firstWindow()
    await expect(win.getByTestId('tab')).toHaveText(['outline.pdf'])
    await expect(win.getByTestId('page-indicator')).toHaveText('1 / 6')
  } finally {
    await app.close()
  }
})

test('a second launch forwards its file to the running app and exits', { tag: '@smoke' }, async () => {
  const userData = makeTempDir('papertidy-single-')
  const app = await launchApp({ userDataDir: userData })
  try {
    const win = await app.firstWindow()
    await expect(win.getByTestId('welcome')).toBeVisible()
    const cmd = appCommand([`--user-data-dir=${userData}`, fixture('simple').path])
    const second = spawn(cmd.command, cmd.args, { stdio: 'ignore' })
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
    const r = await rendered(win)
    expect(r.dpr).toBe(2)
    // The bitmap is rendered at 2× and drawn 1:1 onto device pixels.
    expect(Math.abs(r.bitmapWidth - r.boxWidth)).toBeLessThanOrEqual(1)
    const canvasWidth = await win
      .getByTestId('viewer-canvas')
      .evaluate((c: HTMLCanvasElement) => [c.width, c.clientWidth])
    expect(canvasWidth[0]).toBe((canvasWidth[1] ?? 0) * 2)
  } finally {
    await app.close()
  }
})
