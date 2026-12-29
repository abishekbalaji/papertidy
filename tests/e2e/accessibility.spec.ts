import AxeBuilder from '@axe-core/playwright'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, stubDialogs } from './launch'

// M19 accessibility: axe (WCAG 2.1 A and AA) finds no serious or critical
// problem on the main screens, the modes and the dialogs; the keyboard
// reaches every region.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

/** Serious and critical problems on screen now, as "rule: element" lines. */
async function problems(): Promise<string[]> {
  // Legacy mode runs axe in the page itself (Electron has no new pages for its iframe mode).
  const r = await new AxeBuilder({ page: win })
    .setLegacyMode(true)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 120)}`))
}

test('no serious or critical axe problems: welcome, viewer, every mode, the dialogs', async () => {
  test.setTimeout(120_000)
  app = await launchApp({ args: [fixture('annotated').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  const check = async (where: string): Promise<void> => {
    await win.waitForTimeout(300)
    expect(await problems(), where).toEqual([])
  }

  await check('viewer')
  // The right-click menu (M21).
  await win
    .getByTestId('page-slot')
    .first()
    .click({ button: 'right', position: { x: 40, y: 40 } })
  await expect(win.getByTestId('page-context-menu')).toBeVisible()
  await check('context menu')
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('page-context-menu')).toBeHidden()
  for (const m of ['comment', 'edit', 'organize', 'fill', 'protect', 'tools']) {
    await win.getByTestId(`mode-${m}`).click()
    await check(`mode ${m}`)
  }
  await win.getByTestId('mode-view').click()
  for (const id of [
    'view-command-palette',
    'help-shortcuts',
    'edit-preferences',
    'file-print',
    'doc-optimize',
    'doc-security',
    'doc-ocr',
    'file-properties',
    'doc-add-watermark',
    'doc-compare',
    'file-merge',
    'tools-actions',
    'tools-run-action',
    'tools-watch-folder',
    'doc-crop',
    'doc-extract-pages'
  ]) {
    await menu(id)
    await expect(win.getByRole('dialog')).toBeVisible()
    await check(id)
    await win.keyboard.press('Escape')
    await expect(win.getByRole('dialog')).toBeHidden()
  }
  // The dark theme has its own colours.
  await menu('view-theme-dark')
  await expect(win.locator('html')).toHaveClass(/dark/)
  await check('viewer, dark')
  await menu('help-shortcuts')
  await check('shortcuts, dark')
  await win.keyboard.press('Escape')
  await menu('file-close-tab')
  await expect(win.getByTestId('welcome')).toBeVisible()
  await check('welcome, dark')
  await menu('view-theme-light')
  await check('welcome')
})

test('keyboard only: open a file, move between regions, tabs and modes', async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('welcome')).toBeVisible()
  await stubDialogs(app, { open: [fixture('simple').path, fixture('organizer').path] })
  await win.getByRole('button', { name: 'Open PDF…' }).focus()
  await win.keyboard.press('Enter')
  await expect(win.getByTestId('tab')).toHaveCount(2)
  await expect(win.getByTestId('page-indicator')).toBeVisible()

  // F6 visits the regions in order, and Shift+F6 goes back.
  await win.locator('body').focus()
  const focused = (): Promise<string> =>
    win.evaluate(() => {
      const a = document.activeElement
      return a?.closest('[role="tablist"][aria-label="Open documents"]')
        ? 'tabs'
        : a?.closest('[data-testid="mode-bar"]')
          ? 'modes'
          : a?.closest('[role="toolbar"][aria-label="View"]')
            ? 'toolbar'
            : a?.closest('[data-testid="sidebar"]')
              ? 'sidebar'
              : a?.closest('[data-testid="viewer-scroll"]')
                ? 'page'
                : (a?.tagName ?? '')
    })
  const seen: string[] = []
  for (let i = 0; i < 5; i++) {
    await win.keyboard.press('F6')
    seen.push(await focused())
  }
  expect(seen).toEqual(['tabs', 'modes', 'toolbar', 'sidebar', 'page'])
  await win.keyboard.press('Shift+F6')
  expect(await focused()).toBe('sidebar')

  // The tab bar: arrows open the next tab.
  for (let i = 0; i < 3; i++) await win.keyboard.press('Shift+F6')
  expect(await focused()).toBe('tabs')
  const selected = () => win.locator('[data-testid="tab"][aria-selected="true"]').textContent()
  const first = await selected()
  await win.keyboard.press('ArrowRight')
  await expect.poll(selected).not.toBe(first)
  await expect(win.locator('[data-testid="tab"][aria-selected="true"]')).toBeFocused()
  await win.keyboard.press('ArrowLeft')
  await expect.poll(selected).toBe(first)
  // The tab takes the focus on the next frame.
  await expect(win.locator('[data-testid="tab"][aria-selected="true"]')).toBeFocused()

  // The mode bar: arrows and Enter pick a mode; Escape goes back to View.
  await win.keyboard.press('F6')
  expect(await focused()).toBe('modes')
  await win.keyboard.press('ArrowRight')
  await win.keyboard.press('Enter')
  await expect(win.getByTestId('mode-comment')).toHaveAttribute('aria-pressed', 'true')
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('mode-view')).toHaveAttribute('aria-pressed', 'true')

  // Shift+F6 from the mode bar wraps round to the page.
  await win.keyboard.press('Shift+F6')
  await win.keyboard.press('Shift+F6')
  expect(await focused()).toBe('page')
  await expect(win.getByTestId('viewer-scroll')).toBeFocused()

  // Delete on a focused tab closes it.
  await win.keyboard.press('F6')
  expect(await focused()).toBe('tabs')
  await win.keyboard.press('Delete')
  await expect(win.getByTestId('tab')).toHaveCount(1)
})

test('every visible button has a name a screen reader can say', async () => {
  app = await launchApp({ args: [fixture('annotated').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  for (const m of ['view', 'comment', 'edit', 'fill', 'protect', 'tools']) {
    await win.getByTestId(`mode-${m}`).click()
    const unnamed = await win.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
        .filter((b) => b.offsetParent !== null && b.getAttribute('aria-hidden') !== 'true')
        .filter((b) => !(b.getAttribute('aria-label') ?? b.textContent).trim() && !b.title)
        .map((b) => b.outerHTML.slice(0, 120))
    )
    expect(unnamed, m).toEqual([])
  }
})

test('Edit Text: no serious or critical axe problems with the line editor and its verdict (X1)', async () => {
  app = await launchApp({ args: [fixture('textEditStandard').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.getByTestId('mode-edit').click()
  await expect(win.getByTestId('edit-content-toolbar')).toBeVisible()
  // From the keyboard: the page's lines, one focused.
  await win.getByTestId('content-tool-edittext').focus()
  await win.keyboard.press('Enter')
  await expect(win.getByTestId('line-item').first()).toBeFocused()
  expect(await problems(), 'line group').toEqual([])
  const id = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  // "Invoice number 1042", once the page's text has loaded.
  await win.waitForFunction((d) => window.__papertidyTest?.charPoint(d, 0, 0, 3, 'center') != null, id)
  const at = await win.evaluate((d) => window.__papertidyTest?.charPoint(d, 0, 0, 3, 'center') ?? null, id)
  if (!at) throw new Error('no line to edit')
  await win.mouse.click(at.x, at.y)
  await expect(win.getByTestId('line-editor')).toBeFocused()
  await expect(win.getByTestId('line-verdict')).toHaveAttribute('data-verdict', 'in-place')
  expect(await problems(), 'in place').toEqual([])
  await win.getByTestId('line-editor').fill('Invoice Ω')
  await expect(win.getByTestId('line-verdict')).toHaveAttribute('data-verdict', 'replace')
  expect(await problems(), 'replaced').toEqual([])
  await win.getByTestId('line-editor').fill('Invoice →')
  await expect(win.getByTestId('line-verdict')).toHaveAttribute('data-verdict', 'none')
  expect(await problems(), 'no font').toEqual([])
  await win.keyboard.press('Escape')
})
