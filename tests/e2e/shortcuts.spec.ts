import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// Help > Keyboard Shortcuts… (M19): the cheat sheet and the shortcut editor.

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

const accelerator = (id: string): Promise<string | undefined> =>
  app.evaluate(
    ({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.accelerator ?? undefined,
    id
  )

async function start(userDataDir: string, args: string[] = []): Promise<void> {
  app = await launchApp({ userDataDir, args })
  win = await app.firstWindow()
  await expect(win.getByTestId(args.length ? 'page-indicator' : 'welcome')).toBeVisible()
  await menu('help-shortcuts')
  await expect(win.getByTestId('shortcuts-dialog')).toBeVisible()
}

const row = (id: string) => win.locator(`[data-testid="shortcut-row"][data-id="${id}"]`)

test('the cheat sheet lists menu, tool and viewer keys, filtered', async () => {
  await start(makeTempDir('papertidy-e2e-keys-'))
  expect(await accelerator('help-shortcuts')).toBe('CmdOrCtrl+/')
  await expect(row('file-save').getByTestId('shortcut-keys')).toHaveText('Ctrl+S')
  await expect(row('tool:highlight').getByTestId('shortcut-keys')).toHaveText('H')
  await expect(win.getByTestId('viewer-key-row').first()).toBeVisible()
  await expect(row('edit-undo')).toContainText('Fixed')

  await win.getByTestId('shortcuts-filter').fill('fit width')
  await expect(win.getByTestId('shortcut-row')).toHaveCount(1)
  await expect(row('view-zoom-fit-width').getByTestId('shortcut-keys')).toHaveText('Ctrl+2')
  await win.getByTestId('shortcuts-filter').fill('ctrl+shift+s')
  await expect(row('file-save-as')).toBeVisible()
})

test('remap Zoom In; it stays after a restart; conflicts warn; reset', async () => {
  const userData = makeTempDir('papertidy-e2e-keys-')
  await start(userData)
  await win.getByTestId('shortcuts-filter').fill('zoom in')
  await row('view-zoom-in').getByTestId('shortcut-change').click()
  await expect(row('view-zoom-in').getByTestId('shortcut-recording')).toBeVisible()
  await win.keyboard.press('Control+Alt+I')
  await expect(row('view-zoom-in').getByTestId('shortcut-keys')).toHaveText('Ctrl+Alt+I')
  await expect.poll(() => accelerator('view-zoom-in')).toBe('CmdOrCtrl+Alt+I')

  // Ctrl+S is Save's: the editor offers to move it. (That main keeps a recorded
  // press from the menu is in tests/unit/main/shortcut-recorder.test.ts.)
  await win.getByTestId('shortcuts-filter').fill('fit page')
  await row('view-zoom-fit-page').getByTestId('shortcut-change').click()
  await win.keyboard.press('Control+S')
  await expect(row('view-zoom-fit-page').getByTestId('shortcut-problem')).toContainText('already “Save”')
  await row('view-zoom-fit-page').getByTestId('shortcut-assign').click()
  await expect(row('view-zoom-fit-page').getByTestId('shortcut-keys')).toHaveText('Ctrl+S')
  await expect.poll(() => accelerator('file-save')).toBeFalsy()

  // A bare letter isn't allowed for a menu item.
  await win.getByTestId('shortcuts-filter').fill('print')
  await row('file-print').getByTestId('shortcut-change').click()
  await win.keyboard.press('P')
  await expect(row('file-print').getByTestId('shortcut-problem')).toContainText('A letter alone')

  // A tool key: one letter.
  await win.getByTestId('shortcuts-filter').fill('pen')
  await row('tool:pen').getByTestId('shortcut-change').click()
  await win.keyboard.press('J')
  await expect(row('tool:pen').getByTestId('shortcut-keys')).toHaveText('J')

  await app.close()
  await start(userData, [fixture('simple').path])
  expect(await accelerator('view-zoom-in')).toBe('CmdOrCtrl+Alt+I')
  expect(await accelerator('view-zoom-fit-page')).toBe('CmdOrCtrl+S')
  // The new tool key works.
  await win.getByTestId('shortcuts-close').click()
  await menu('view-comment-toolbar')
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
  await win.locator('body').press('J')
  await expect(win.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true')
  await expect(win.getByTestId('tool-pen')).toHaveAttribute('title', 'Pen (J)')

  // Reset one, then all.
  await menu('help-shortcuts')
  await win.getByTestId('shortcuts-filter').fill('zoom in')
  await row('view-zoom-in').getByTestId('shortcut-reset').click()
  await expect.poll(() => accelerator('view-zoom-in')).toBe('CmdOrCtrl+=')
  await win.getByTestId('shortcuts-reset-all').click()
  await win.getByTestId('confirm-ok').click()
  await expect.poll(() => accelerator('file-save')).toBe('CmdOrCtrl+S')
  await expect.poll(() => accelerator('view-zoom-fit-page')).toBe('CmdOrCtrl+0')
})
