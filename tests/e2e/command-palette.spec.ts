import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// View > Command Palette… (M19): every menu action, found by typing.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function palette(): Promise<void> {
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-command-palette')?.click as () => void)()
  })
  await expect(win.getByTestId('command-palette')).toBeVisible()
}

/** Every runnable menu item's id, read from the menu itself. */
const menuIds = (): Promise<string[]> =>
  app.evaluate(({ Menu }) => {
    const ids: string[] = []
    const skip = new Set([
      'cut',
      'copy',
      'paste',
      'pasteandmatchstyle',
      'selectall',
      'delete',
      'undo',
      'redo'
    ])
    const walk = (items: Electron.MenuItem[]): void => {
      for (const i of items) {
        if (!i.visible || i.type === 'separator') continue
        if (i.submenu) walk(i.submenu.items)
        else if (i.id && !skip.has(i.role?.toLowerCase() ?? '') && i.id !== 'view-command-palette')
          ids.push(i.id)
      }
    }
    walk(Menu.getApplicationMenu()?.items ?? [])
    return ids
  })

test('lists every menu action; Ctrl+K opens it; disabled without a document', async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  expect(
    await app.evaluate(
      ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('view-command-palette')?.accelerator
    )
  ).toBe('CmdOrCtrl+K')
  await palette()

  const keys = await win.getByTestId('palette-item').evaluateAll((els) => els.map((e) => e.dataset['key']))
  const ids = await menuIds()
  expect(ids.length).toBeGreaterThan(80)
  for (const id of ids) expect(keys, id).toContain(`id:${id}`)
  // Role items without an id (Quit, Full Screen) are there too, and the tools.
  expect(keys.some((k) => k?.startsWith('at:'))).toBe(true)
  expect(keys).toContain('tool:highlight')

  const input = win.getByTestId('palette-input')
  await input.fill('rotate page right')
  const first = win.getByTestId('palette-item').first()
  await expect(first).toContainText('Rotate Page Right')
  await expect(first).toContainText('Document')
  await expect(first).toHaveAttribute('aria-disabled', 'true')
  await input.press('Enter')
  await expect(win.getByTestId('command-palette')).toBeVisible()

  // A radio item: the theme.
  await input.fill('theme dark')
  await expect(win.getByTestId('palette-item').first()).toContainText('Dark')
  await input.press('Enter')
  await expect(win.getByTestId('command-palette')).toBeHidden()
  await expect(win.locator('html')).toHaveClass(/dark/)
  await palette()
  await win.getByTestId('palette-input').fill('theme dark')
  await expect(win.getByTestId('palette-item').first().getByLabel('On')).toBeVisible()
  await win.getByTestId('palette-input').press('Escape')
  await expect(win.getByTestId('command-palette')).toBeHidden()
})

test('runs a menu action and a comment tool on the open document', async () => {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  const docId = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  const box = () => win.evaluate((id) => window.__papertidyTest?.viewer(id)?.pageBoxes[0], docId)
  const before = await box()
  expect(before && before.width < before.height).toBe(true)

  // The palette lists the menu as it was when it opened: just after a file opens, the
  // menu may not have enabled the page commands yet. Reopen until it has.
  await expect
    .poll(async () => {
      await palette()
      await win.getByTestId('palette-input').fill('rpr')
      const item = win.getByTestId('palette-item').first()
      await expect(item).toContainText('Rotate Page Right')
      if ((await item.getAttribute('aria-disabled')) !== 'true') return true
      await win.keyboard.press('Escape')
      await expect(win.getByTestId('command-palette')).toBeHidden()
      return false
    })
    .toBe(true)
  await win.getByTestId('palette-input').press('Enter')
  await expect
    .poll(async () => {
      const b = await box()
      return b ? b.width > b.height : false
    })
    .toBe(true)

  // Arrow keys move; Enter runs the chosen one.
  await palette()
  await win.getByTestId('palette-input').fill('highlight')
  await expect(win.getByTestId('palette-item').first()).toContainText('Comment tools › Highlight')
  await win.getByTestId('palette-input').press('ArrowDown')
  await win.getByTestId('palette-input').press('ArrowUp')
  await win.getByTestId('palette-input').press('Enter')
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
  await expect(win.getByTestId('tool-highlight')).toHaveAttribute('aria-pressed', 'true')
})
