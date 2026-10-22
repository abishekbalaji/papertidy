import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
  await expect(win.getByTestId('form-field').first()).toBeVisible()
}

const field = (name: string, nth = 0) =>
  win.locator(`[data-testid="form-field"][data-field="${name}"]`).nth(nth)
const editor = () => win.getByTestId('field-editor')

/** A field's value (or values, or checked state) from the engine. */
const value = (name: string, what: 'value' | 'values' | 'checked' = 'value', nth = 0, page = 0) =>
  win.evaluate(
    async ([id, n, w, i, p]) => {
      const r = await window.__folioTest?.pageFields(id, p)
      const f = r?.ok ? r.value.filter((x) => x.name === n)[i] : undefined
      return f ? f[w] : null
    },
    [doc, name, what, nth, page] as const
  )
const undoLabel = () => win.evaluate((id) => window.__folioTest?.edit(id).undoLabel, doc)

test('type into a text field; Enter commits as one undo step; Esc cancels', async () => {
  await open('forms')
  await field('name').click()
  await expect(editor()).toBeFocused()
  await expect(editor()).toHaveValue('Ada Lovelace')
  await win.keyboard.type('Grace Hopper')
  await win.keyboard.press('Enter')
  await expect(editor()).toBeHidden()
  await expect.poll(() => value('name')).toBe('Grace Hopper')
  expect(await undoLabel()).toBe('Fill Field')
  // Esc leaves the value as it was.
  await field('name').click()
  await win.keyboard.type('Nobody')
  await win.keyboard.press('Escape')
  await expect(editor()).toBeHidden()
  expect(await value('name')).toBe('Grace Hopper')
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect.poll(() => value('name')).toBe('Ada Lovelace')
})

test('clicking away commits; max length and multi-line fields', async () => {
  await open('forms')
  await field('short').click()
  await win.keyboard.type('abcdefgh')
  await expect(editor()).toHaveValue('abcde')
  await win
    .getByTestId('page-slot')
    .first()
    .click({ position: { x: 500, y: 700 } })
  await expect.poll(() => value('short')).toBe('abcde')
  await field('notes').click()
  await win.keyboard.press('Control+A')
  await win.keyboard.type('First line')
  await win.keyboard.press('Enter')
  await win.keyboard.type('Second line')
  await win.keyboard.press('Control+Enter')
  await expect.poll(() => value('notes')).toBe('First line\nSecond line')
})

test('check boxes, radio buttons and a dropdown', async () => {
  await open('forms')
  await field('agree').click()
  await expect.poll(() => value('agree', 'checked')).toBe(true)
  await expect(field('agree')).toHaveAttribute('aria-checked', 'true')
  await field('size', 1).click()
  await expect.poll(() => value('size', 'checked', 1)).toBe(true)
  await field('size', 0).click()
  await expect.poll(() => value('size', 'checked', 0)).toBe(true)
  expect(await value('size', 'checked', 1)).toBe(false)
  await field('color').selectOption('Blue')
  await expect.poll(() => value('color')).toBe('Blue')
})

test('a multi-select list keeps several choices', async () => {
  await open('formsExtra')
  await field('colors').click()
  await editor().selectOption(['Red', 'Blue'])
  await win
    .getByTestId('page-slot')
    .first()
    .click({ position: { x: 500, y: 760 } })
  await expect.poll(() => value('colors', 'values')).toEqual(['Red', 'Blue'])
})

test('read-only fields can’t be changed; required ones are outlined', async () => {
  await open('formsExtra')
  await expect(field('id')).toHaveCSS('pointer-events', 'none')
  await expect(field('name')).toHaveClass(/outline-red-500/)
  await expect(field('total')).not.toHaveClass(/outline-red-500/)
})
