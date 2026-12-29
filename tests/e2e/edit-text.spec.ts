import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// X1: Edit Text, a line of the page's own text, in place or replaced.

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
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-edit-content')?.click as () => void)()
  })
  await expect(win.getByTestId('edit-content-toolbar')).toBeVisible()
  let last = -1
  await expect
    .poll(async () => {
      const z = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? -1
      const still = z === last
      last = z
      return still
    })
    .toBe(true)
  await win.getByTestId('content-tool-edittext').click()
}

/** A page-space point on page 0, on screen. */
async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

const search = (needle: string) =>
  win.evaluate(
    async ({ id, needle }) => {
      const r = await window.__papertidyTest?.search(id, needle, 0, 1)
      return r?.ok ? r.value.length : -1
    },
    { id: doc, needle }
  )
const objects = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.contentObjects(id, 0)
    return r?.ok ? r.value : []
  }, doc)

/** Points at a line (outlined), then clicks it open. */
async function openLine(x: number, y: number): Promise<void> {
  const at = await screen(x, y)
  await win.mouse.move(at.x, at.y)
  await expect(win.getByTestId('line-hover')).toBeVisible()
  await win.mouse.click(at.x, at.y)
  await expect(win.getByTestId('line-editor')).toBeFocused()
}

test('a line edits in place: same font, one undo step, the old text gone', async () => {
  await open('textEditStandard')
  // "Invoice number 1042": baseline y 72, 12 pt, from x 72.
  await openLine(110, 68)
  const editor = win.getByTestId('line-editor')
  await expect(editor).toHaveValue('Invoice number 1042')
  const verdict = win.getByTestId('line-verdict')
  await expect(verdict).toHaveAttribute('data-verdict', 'in-place')
  await expect(verdict).toContainText('Edits in place')
  await expect(verdict).toContainText('Helvetica')
  await editor.fill('Invoice number 1043')
  await expect(verdict).toHaveAttribute('data-verdict', 'in-place')
  await win.keyboard.press('Enter')
  await expect(editor).toHaveCount(0)
  await expect.poll(() => search('Invoice number 1043')).toBe(1)
  expect(await search('1042')).toBe(0)
  expect(await objects()).toEqual([])
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)).toBe('Edit Text')
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(() => search('Invoice number 1042')).toBe(1)
})

test('a character its font lacks: "Replaced" in the closest font, marked for the session; Esc keeps the line', async () => {
  await open('textEditStandard')
  await openLine(110, 68)
  const editor = win.getByTestId('line-editor')
  const verdict = win.getByTestId('line-verdict')
  await editor.fill('Invoice Ω 1042')
  await expect(verdict).toHaveAttribute('data-verdict', 'replace')
  await expect(verdict).toContainText('Replaced: closest font Noto Sans')
  await expect(verdict).toContainText('can’t show Ω')
  // No font PaperTidy has shows an arrow: said before Enter.
  await editor.fill('Invoice → 1042')
  await expect(verdict).toHaveAttribute('data-verdict', 'none')
  await expect(verdict).toContainText('No font PaperTidy has can show this text')
  await editor.fill('Invoice Ω 1042')
  // Esc: nothing changes.
  await win.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  expect(await search('Invoice number 1042')).toBe(1)

  await openLine(110, 68)
  await win.getByTestId('line-editor').fill('Invoice Ω 1042')
  await win.keyboard.press('Enter')
  await expect.poll(() => search('Invoice Ω 1042')).toBe(1)
  expect(await search('Invoice number')).toBe(0)
  await expect.poll(async () => (await objects()).length).toBe(1)
  const marked = win.locator('[data-testid="content-object"][data-replaced]')
  await expect(marked).toHaveCount(1)
  await expect(marked).toHaveAttribute('title', /Replaced text, set in Noto Sans/)
  await marked.hover()
  await expect(win.getByTestId('replaced-marker')).toBeVisible()
})

test('says why a line can’t edit in place before typing', async () => {
  await open('textEditMixed')
  // "Mixed fonts here": baseline y 402.
  await openLine(110, 398)
  const verdict = win.getByTestId('line-verdict')
  await expect(verdict).toHaveAttribute('data-verdict', 'replace')
  await expect(verdict).toContainText('mixes fonts')
  await win.keyboard.press('Escape')
})

test('clicking another line while typing writes the first and opens the second', async () => {
  await open('textEditStandard')
  await openLine(110, 68)
  await win.getByTestId('line-editor').fill('Invoice number 7')
  // "Total due: $250.00": baseline y 102, 14 pt.
  const at = await screen(110, 97)
  await win.mouse.click(at.x, at.y)
  await expect.poll(() => search('Invoice number 7')).toBe(1)
  const editor = win.getByTestId('line-editor')
  await expect(editor).toHaveValue('Total due: $250.00')
  await expect(editor).toBeFocused()
})

/** The focused element's accessible name. */
const focused = (): Promise<string> =>
  win.evaluate(
    () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? ''
  )

test('keyboard only: choose the tool, move through lines and pages, edit, and come back to the line', async () => {
  await open('textEditStandard')
  await win.getByTestId('content-tool-select').click()
  // The tool from the keyboard: focus goes to the current page's first line.
  await win.getByTestId('content-tool-edittext').focus()
  await win.keyboard.press('Enter')
  await expect.poll(focused).toBe('Line 1 of 9: Invoice number 1042')
  await expect(win.getByTestId('line-group')).toHaveAttribute('aria-label', 'Lines on page 1')
  await win.keyboard.press('ArrowDown')
  await win.keyboard.press('ArrowDown')
  await expect.poll(focused).toBe('Line 3 of 9: Bold heading here')

  // Enter edits it; Enter writes it; focus is back on the line.
  await win.keyboard.press('Enter')
  const editor = win.getByTestId('line-editor')
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('Bold heading here')
  await editor.fill('Bold heading, edited')
  await win.keyboard.press('Enter')
  await expect.poll(() => search('Bold heading, edited')).toBe(1)
  await expect.poll(focused).toBe('Line 3 of 9: Bold heading, edited')
  // Esc drops a change and comes back too.
  await win.keyboard.press('Enter')
  await expect(editor).toBeFocused()
  await editor.fill('Never written')
  await win.keyboard.press('Escape')
  await expect.poll(focused).toBe('Line 3 of 9: Bold heading, edited')
  expect(await search('Never written')).toBe(0)

  // End, then on past the page's last line to the next page; Page Up back.
  await win.keyboard.press('End')
  await expect.poll(focused).toBe('Line 9 of 9: Third paragraph line')
  await win.keyboard.press('ArrowDown')
  await expect.poll(focused).toBe('Line 1 of 1: On a rotated page')
  await expect(win.getByTestId('line-group')).toHaveAttribute('aria-label', 'Lines on page 2')
  await win.keyboard.press('PageUp')
  await expect.poll(focused).toBe('Line 1 of 9: Invoice number 1042')
  await win.keyboard.press('Home')

  // A replaced line is a text box PaperTidy added: Enter opens its own editor.
  await win.keyboard.press('Enter')
  await editor.fill('Invoice Ω 1042')
  await win.keyboard.press('Enter')
  await expect.poll(() => search('Invoice Ω 1042')).toBe(1)
  await expect.poll(focused).toMatch(/^Line \d+ of \d+: Invoice Ω 1042$/)
  await win.keyboard.press('Enter')
  await expect(win.getByTestId('content-text-editor')).toBeFocused()
  await win.keyboard.press('Escape')
  await expect.poll(focused).toMatch(/^Line \d+ of \d+: Invoice Ω 1042$/)
})
