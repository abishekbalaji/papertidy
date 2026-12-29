import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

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
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await expect(win.getByTestId('form-field').first()).toBeVisible()
}

const field = (name: string, nth = 0) =>
  win.locator(`[data-testid="form-field"][data-field="${name}"]`).nth(nth)
const editor = () => win.getByTestId('field-editor')

/** A field's value (or values, or checked state) from the engine. */
const value = (name: string, what: 'value' | 'values' | 'checked' = 'value', nth = 0, page = 0) =>
  win.evaluate(
    async ([id, n, w, i, p]) => {
      const r = await window.__papertidyTest?.pageFields(id, p)
      const f = r?.ok ? r.value.filter((x) => x.name === n)[i] : undefined
      return f ? f[w] : null
    },
    [doc, name, what, nth, page] as const
  )
const undoLabel = () => win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)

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

test('Tab and Shift+Tab move through fields in tab order, across pages', async () => {
  await open('formsExtra')
  await field('name').click()
  await win.keyboard.type('Ada')
  // name → (id is read-only) → subscribe
  await win.keyboard.press('Tab')
  await expect(field('subscribe')).toBeFocused()
  await expect.poll(() => value('name')).toBe('Ada')
  await win.keyboard.press('Space')
  await expect.poll(() => value('subscribe', 'checked')).toBe(true)
  // The page re-renders with the new value; the check box keeps the focus.
  await expect(field('subscribe')).toBeFocused()
  await win.keyboard.press('Shift+Tab')
  await expect(editor()).toHaveValue('Ada')
  await win.keyboard.press('Escape')
  // From "total" (last on page 1), Tab goes to "notes" on page 2.
  await field('total').click()
  await win.keyboard.press('Tab')
  await expect(editor()).toBeFocused()
  await expect(editor()).toHaveAttribute('aria-label', 'notes')
  // On screen, wherever the scrolling left it (page 1 may still fill most of the window).
  await expect(editor()).toBeInViewport()
})

test('the form bar: scripts never run, highlight toggle, XFA notices', async () => {
  await open('formsExtra')
  await expect(win.getByTestId('form-bar')).toContainText('This document has form fields.')
  await expect(win.getByTestId('form-bar-scripts')).toBeVisible()
  await expect(field('name')).toHaveClass(/bg-sky-400/)
  await win.getByRole('button', { name: 'Highlight fields' }).click()
  await expect(field('name')).not.toHaveClass(/bg-sky-400/)
  await win.getByRole('button', { name: 'Close the form bar' }).click()
  await expect(win.getByTestId('form-bar')).toBeHidden()
  await app.close()

  await open('xfaHybrid')
  await expect(win.getByTestId('form-bar-xfa')).toContainText('also has an XFA version')
  await field('hybridName').click()
  await win.keyboard.type('Typed')
  await win.keyboard.press('Enter')
  // The XFA part is gone: the notice goes with it.
  await expect(win.getByTestId('form-bar-xfa')).toBeHidden()
  await app.close()

  app = await launchApp({ args: [fixture('xfaPure').path] })
  win = await app.firstWindow()
  await expect(win.getByTestId('form-bar-xfa')).toContainText('uses XFA, which PaperTidy can’t show or fill')
})

test('typing straight on in the next field survives the page re-rendering with the last value', async () => {
  await open('forms')
  // Tab order here is /Annots order: name, then notes (same page).
  await field('name').click()
  await win.keyboard.type('Grace')
  await win.keyboard.press('Tab')
  await win.keyboard.press('Control+A')
  await win.keyboard.type('Typed while the page re-renders')
  await expect.poll(() => value('name')).toBe('Grace')
  await expect(editor()).toHaveValue('Typed while the page re-renders')
  await win.keyboard.press('Control+Enter')
  await expect.poll(() => value('notes')).toBe('Typed while the page re-renders')
})

test('Reset form from the form bar and from the form’s own Reset button; undo brings values back', async () => {
  await open('forms')
  await win.getByRole('button', { name: 'Reset form' }).click()
  await expect.poll(() => value('name')).toBe('')
  expect(await undoLabel()).toBe('Reset Form')
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect.poll(() => value('name')).toBe('Ada Lovelace')
  // The fixture's push button has a ResetForm action.
  await field('reset').click()
  await expect.poll(() => value('name')).toBe('')
})

test('Flatten Form Fields: the fields become part of the page; Ctrl+Z restores them', async () => {
  await open('forms')
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('doc-flatten-form')?.click as () => void)()
  })
  await expect(win.getByText('Flattened 11 fields into the page.')).toBeVisible()
  await expect(win.getByTestId('form-field')).toHaveCount(0)
  await expect(win.getByTestId('form-bar')).toBeHidden()
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('form-field').first()).toBeVisible()
  await expect.poll(() => value('name')).toBe('Ada Lovelace')
})

test('export form data as FDF, XFDF or JSON; import it into another copy as one undo step', async () => {
  const dir = makeTempDir('papertidy-formdata-')
  await open('forms')
  await field('name').click()
  await win.keyboard.type('Grace Hopper')
  await win.keyboard.press('Enter')
  await field('agree').click()
  await expect.poll(() => value('agree', 'checked')).toBe(true)
  for (const ext of ['fdf', 'xfdf', 'json']) {
    await stubDialogs(app, { save: join(dir, `data.${ext}`) })
    await app.evaluate(({ Menu }) => {
      ;(Menu.getApplicationMenu()?.getMenuItemById('file-export-form')?.click as () => void)()
    })
    await expect(win.getByText(`to data.${ext}`)).toBeVisible()
  }
  expect(readFileSync(join(dir, 'data.fdf'), 'utf8')).toContain('/T (name) /V (Grace Hopper)')
  expect(readFileSync(join(dir, 'data.xfdf'), 'utf8')).toContain('<field name="agree">')
  const json = JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8')) as { fields: Record<string, unknown> }
  expect(json.fields['agree']).toBe('Yes')
  await app.close()

  // Into a fresh copy, from FDF; a JSON file with a name the form doesn't have says so.
  await open('forms')
  await stubDialogs(app, { open: [join(dir, 'data.fdf')] })
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('file-import-form')?.click as () => void)()
  })
  await expect.poll(() => value('name')).toBe('Grace Hopper')
  expect(await value('agree', 'checked')).toBe(true)
  expect(await undoLabel()).toBe('Import Form Data')
  writeFileSync(join(dir, 'other.json'), JSON.stringify({ fields: { name: 'From JSON', nobody: 'x' } }))
  await stubDialogs(app, { open: [join(dir, 'other.json')] })
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('file-import-form')?.click as () => void)()
  })
  await expect(win.getByText('Not in this form: nobody.')).toBeVisible()
  await expect.poll(() => value('name')).toBe('From JSON')
})
