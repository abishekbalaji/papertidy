import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  doc = (await win.getByTestId('tab').first().getAttribute('data-doc-id')) ?? ''
}

test.afterEach(async () => {
  await app.close()
})

async function goTo(page: number): Promise<void> {
  const input = win.getByTestId('page-input')
  await input.click()
  await input.fill(String(page + 1))
  await input.press('Enter')
}

/** Client point of a character, once its page text has loaded. */
async function at(page: number, line: number, char: number, edge: 'start' | 'center' | 'end' = 'center') {
  const get = () =>
    win.evaluate(
      ({ doc, page, line, char, edge }) =>
        window.__papertidyTest?.charPoint(doc, page, line, char, edge) ?? null,
      { doc, page, line, char, edge }
    )
  await expect.poll(async () => (await get()) !== null).toBe(true)
  const p = await get()
  if (!p) throw new Error('no point')
  return p
}

/** Sets a zoom and waits until the viewer has applied it (points computed earlier would be stale). */
async function zoomTo(value: string): Promise<void> {
  await win.getByTestId('zoom-select').selectOption(value)
  let last = -1
  await expect
    .poll(async () => {
      const z = await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom ?? -1, doc)
      const stable = z === last
      last = z
      return stable
    })
    .toBe(true)
}

async function drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 })
  await win.mouse.move(to.x, to.y, { steps: 4 })
  await win.mouse.up()
}

async function copied(): Promise<string> {
  await app.evaluate(async ({ clipboard }) => {
    await clipboard.writeText('<<empty>>')
  })
  await win.keyboard.press('Control+C')
  let text = ''
  await expect
    .poll(async () => {
      text = await app.evaluate(({ clipboard }) => clipboard.readText())
      return text
    })
    .not.toBe('<<empty>>')
  return text
}

test('drag-select across hyphenated lines copies the fixture text', async () => {
  await open('textFeatures')
  await zoomTo('fit-page')
  // From the start of "The" to the end of "capitalised."
  const start = await at(0, 0, 0, 'start')
  const lastLine = 'Five stays capitalised.'
  const end = await at(0, 4, lastLine.length - 1, 'end')
  await drag(start, end)
  await expect(win.getByTestId('selection-overlay')).toBeVisible()
  expect(await copied()).toBe(fixture('textFeatures').expect?.['copyPage0'])
})

test('double-click selects a word, triple-click a line; Escape and blank clicks clear', async () => {
  await open('textFeatures')
  await zoomTo('fit-page')
  const offline = await at(0, 0, 'The first of'.length) // inside "offline"
  await win.mouse.dblclick(offline.x, offline.y)
  expect(await copied()).toBe('offline')

  const line2 = await at(0, 2, 3)
  await win.mouse.click(line2.x, line2.y, { clickCount: 3 })
  expect(await copied()).toBe('ated sentence.')

  await win.keyboard.press('Escape')
  await expect(win.getByTestId('selection-overlay')).toHaveCount(0)

  await win.mouse.dblclick(offline.x, offline.y)
  await expect(win.getByTestId('selection-overlay')).toBeVisible()
  const blank = await at(0, 4, 0)
  await win.mouse.click(blank.x, blank.y + 300)
  await expect(win.getByTestId('selection-overlay')).toHaveCount(0)
})

test('Select All (Ctrl+A) selects the whole document’s text; Edit > Copy works too', async () => {
  await open('textFeatures')
  await goTo(1)
  await win.getByTestId('viewer-scroll').focus()
  await app.evaluate(({ Menu }) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById('edit-select-all')?.click as
      (() => void) | undefined
    click?.()
  })
  await expect(win.getByTestId('selection-overlay').first()).toBeVisible()
  // Pages 1–4 have text; page 5 has none, so the selection ends on page 4 (M21).
  expect(await win.evaluate(() => window.__papertidyTest?.textSelection())).toMatchObject({ from: 0, to: 3 })
  const expected = fixture('textFeatures').expect as { copyPage0: string; columnOrder: string[] }
  const text = await copied()
  expect(text.startsWith(expected.copyPage0)).toBe(true)
  for (const line of expected.columnOrder) expect(text).toContain(line)
  expect(text.trimEnd().endsWith('Rotate 90 page text')).toBe(true)
})

test('Select All on 1500 pages spans them all; copying shows progress, and Cancel copies nothing', async () => {
  test.setTimeout(90_000)
  await open('pages1500')
  await win.getByTestId('viewer-scroll').focus()
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('edit-select-all')?.click as () => void)()
  })
  await expect
    .poll(() => win.evaluate(() => window.__papertidyTest?.textSelection()))
    .toMatchObject({
      from: 0,
      to: 1499
    })
  await app.evaluate(async ({ clipboard }) => {
    await clipboard.writeText('<<empty>>')
  })
  await win.keyboard.press('Control+C')
  const toast = win.getByText(/^Copying… page \d+ of 1500$/)
  await expect(toast).toBeVisible()
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(toast).toBeHidden()
  await win.waitForTimeout(500)
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('<<empty>>')

  // Highlighting all 1500 pages asks first; Cancel adds nothing.
  await win.getByTestId('mode-comment').click()
  await win.getByTestId('tool-highlight').click()
  await expect(win.getByText('Mark up 1500 pages?')).toBeVisible()
  await win.getByTestId('confirm-cancel').click()
  const doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  const annots = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(annots).toBe(0)
})

test('selection across a page break joins pages with a blank line', async () => {
  await open('simple')
  await zoomTo('0.5')
  const from = await at(0, 0, 'Hello '.length, 'start')
  const to = await at(1, 0, 'Second page'.length - 1, 'end')
  await drag(from, to)
  const text = await copied()
  expect(text.startsWith('Folio\nThe quick brown fox jumps over the lazy dog.\n')).toBe(true)
  expect(text.endsWith('\n\nSecond page')).toBe(true)
})

test('rotated text and a /Rotate 90 page select by their glyphs', async () => {
  await open('textFeatures')
  await goTo(2)
  await zoomTo('fit-page')
  // Line 1 on page 3 is the 90°-rotated run "Rotated text sample".
  const r = await at(2, 1, 2)
  await win.mouse.dblclick(r.x, r.y)
  expect(await copied()).toBe('Rotated')

  await goTo(3)
  const s = await at(3, 0, 0, 'start')
  const e = await at(3, 0, 'Rotate 90 page text'.length - 1, 'end')
  await drag(s, e)
  expect(await copied()).toBe('Rotate 90 page text')
})

test('non-Latin text copies intact', async () => {
  await open('nonLatinGenerated')
  await zoomTo('fit-page')
  const p = await at(0, 0, 2)
  await win.mouse.click(p.x, p.y, { clickCount: 3 })
  expect(await copied()).toBe('Привет, мир — Cyrillic')
})
