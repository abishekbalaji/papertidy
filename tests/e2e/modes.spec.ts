import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Tool modes (M19): View / Comment / Edit / Organize / Fill & Sign / Protect / Tools.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const mode = (id: string) => win.getByTestId(`mode-${id}`)

/** Which of the modes' toolbars and panels are showing. */
const showing = (): Promise<string[]> =>
  win.evaluate(() =>
    [
      'comment-toolbar',
      'fill-sign-toolbar',
      'edit-content-toolbar',
      'redact-toolbar',
      'form-toolbar',
      'organizer',
      'tools-panel',
      'mode-actions'
    ].filter((id) => document.querySelector(`[data-testid="${id}"]`) !== null)
  )

test('each mode shows its tools and closes the others; Escape and View go back', async () => {
  await open()
  await expect(mode('view')).toHaveAttribute('aria-pressed', 'true')
  expect(await showing()).toEqual([])

  await mode('comment').click()
  await expect(mode('comment')).toHaveAttribute('aria-pressed', 'true')
  expect(await showing()).toEqual(['comment-toolbar'])

  await mode('fill').click()
  expect(await showing()).toEqual(['fill-sign-toolbar'])

  await mode('edit').click()
  await expect.poll(showing).toEqual(['edit-content-toolbar', 'mode-actions'])
  await win.getByTestId('mode-prepare-form').click()
  await expect.poll(showing).toEqual(['form-toolbar', 'mode-actions'])
  await expect(mode('edit')).toHaveAttribute('aria-pressed', 'true')

  await mode('protect').click()
  await expect.poll(showing).toEqual(['redact-toolbar', 'mode-actions'])
  await expect(win.getByTestId('mode-action-doc-security')).toBeVisible()

  await mode('organize').click()
  await expect.poll(showing).toEqual(['organizer'])
  await expect(mode('organize')).toHaveAttribute('aria-pressed', 'true')

  await mode('tools').click()
  await expect.poll(showing).toEqual(['tools-panel'])
  // A tool from the panel runs its menu item.
  await win.getByTestId('tools-item-doc-optimize').click()
  await expect(win.getByRole('dialog')).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(win.getByRole('dialog')).toBeHidden()
  // That Escape closed the dialog, not the mode.
  await expect(mode('tools')).toHaveAttribute('aria-pressed', 'true')

  // Escape with nothing else to do goes back to View.
  await mode('comment').click()
  await win
    .getByTestId('viewer-scroll')
    .click({ position: { x: 5, y: 5 } })
    .catch(() => undefined)
  await win.locator('body').press('Escape')
  await expect(mode('view')).toHaveAttribute('aria-pressed', 'true')
  expect(await showing()).toEqual([])
})

test('the menu toggles switch modes; the mode bar works from the keyboard', async () => {
  await open()
  await menu('view-comment-toolbar')
  await expect(mode('comment')).toHaveAttribute('aria-pressed', 'true')
  await menu('view-redact')
  await expect(mode('protect')).toHaveAttribute('aria-pressed', 'true')
  expect(await showing()).toEqual(['redact-toolbar', 'mode-actions'])
  // The same toggle again: back to View.
  await menu('view-redact')
  await expect(mode('view')).toHaveAttribute('aria-pressed', 'true')
  await menu('doc-organize')
  await expect(mode('organize')).toHaveAttribute('aria-pressed', 'true')
  await menu('doc-organize')
  await expect(mode('view')).toHaveAttribute('aria-pressed', 'true')

  // One tab stop; arrows move; Enter picks.
  await expect(mode('view')).toHaveAttribute('tabindex', '0')
  await expect(mode('comment')).toHaveAttribute('tabindex', '-1')
  await mode('view').focus()
  await win.keyboard.press('ArrowRight')
  await expect(mode('comment')).toBeFocused()
  await win.keyboard.press('End')
  await expect(mode('tools')).toBeFocused()
  await win.keyboard.press('ArrowRight')
  await expect(mode('view')).toBeFocused()
  await win.keyboard.press('ArrowLeft')
  await win.keyboard.press('Enter')
  await expect(mode('tools')).toHaveAttribute('aria-pressed', 'true')
})
