import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { launchApp } from './launch'

// Search & Redact (M10): terms and presets, the results list, marking
// the ticked hits; editing the patterns.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

const LINES = [
  'CONFIDENTIAL memo for the team',
  'Contact ada@example.com or bob@example.org today.',
  'Phone +44 20 7946 0958; card 4111 1111 1111 1111.',
  'Employee EMP-123456 and EMP-654321 joined.',
  'This line has nothing to find.'
]

async function makePdf(): Promise<number[]> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = new mupdf.PDFDocument()
  const font = d.addSimpleFont(new mupdf.Font('Helvetica'))
  const ops = LINES.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${l}) Tj ET`).join('\n')
  d.insertPage(-1, d.addPage([0, 0, 612, 792], 0, d.addObject({ Font: { F1: font } }), ops))
  d.insertPage(
    -1,
    d.addPage(
      [0, 0, 612, 792],
      0,
      d.addObject({ Font: { F1: font } }),
      'BT /F1 12 Tf 72 720 Td (Second page: carol@example.net) Tj ET'
    )
  )
  return Array.from(d.saveToBuffer('compress').asUint8Array())
}

async function open(): Promise<void> {
  app = await launchApp()
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  const bytes = await makePdf()
  doc = await win.evaluate(
    (b) => window.__papertidyTest?.openNew('search.pdf', new Uint8Array(b).buffer) ?? Promise.resolve(''),
    bytes
  )
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-redact')?.click as () => void)()
  })
  await expect(win.getByTestId('redact-panel')).toBeVisible()
}

const marks = (page = 0) =>
  win.evaluate(
    async ({ id, page }) => {
      const r = await window.__papertidyTest?.pageAnnotations(id, page)
      return r?.ok ? r.value.filter((a) => a.type === 'Redact').length : -1
    },
    { id: doc, page }
  )

test('a term and the email preset: hits listed with context; untick one; mark the rest', async () => {
  await open()
  const panel = win.getByTestId('redact-panel')
  await panel.getByTestId('redact-terms').fill('confidential')
  await panel.getByTestId('preset-email').check()
  await panel.getByTestId('redact-search').click()
  await expect(panel.getByTestId('redact-results-count')).toHaveText('4 found, 4 ticked')
  const hits = panel.getByTestId('redact-hit')
  await expect(hits.nth(0)).toContainText('CONFIDENTIAL')
  await expect(hits.nth(1)).toContainText('ada@example.com')
  await expect(hits.nth(3)).toContainText('carol@example.net')
  // Leave bob's address alone.
  await hits.nth(2).getByRole('checkbox').uncheck()
  await panel.getByTestId('redact-mark-hits').click()
  await expect.poll(() => marks(0)).toBe(2)
  await expect.poll(() => marks(1)).toBe(1)
  expect((await win.evaluate((id) => window.__papertidyTest?.edit(id), doc))?.undoLabel).toBe(
    'Marks for Redaction'
  )
})

test('phone and card presets; whole words; a bad regular expression is explained', async () => {
  await open()
  const panel = win.getByTestId('redact-panel')
  await panel.getByTestId('preset-phone').check()
  await panel.getByTestId('preset-card').check()
  await panel.getByTestId('redact-search').click()
  await expect(panel.getByTestId('redact-results-count')).toHaveText('2 found, 2 ticked')
  await expect(panel.getByTestId('redact-hit').nth(0)).toContainText('+44 20 7946 0958')
  await expect(panel.getByTestId('redact-hit').nth(1)).toContainText('4111 1111 1111 1111')

  await panel.getByTestId('preset-phone').uncheck()
  await panel.getByTestId('preset-card').uncheck()
  await panel.getByTestId('redact-terms').fill('team')
  await panel.getByTestId('redact-whole').check()
  await panel.getByTestId('redact-search').click()
  await expect(panel.getByTestId('redact-results-count')).toHaveText('1 found, 1 ticked')

  await panel.getByTestId('redact-regex').check()
  await panel.getByTestId('redact-terms').fill('EMP-(\\d{6}')
  await panel.getByTestId('redact-search').click()
  await expect(panel.getByTestId('redact-search-error')).toContainText('valid pattern')
})

test('a pattern of my own, saved in the settings, finds what it should', async () => {
  await open()
  const panel = win.getByTestId('redact-panel')
  await panel.getByTestId('redact-edit-presets').click()
  const dlg = win.getByTestId('presets-dialog')
  await dlg.getByTestId('preset-add').click()
  const row = dlg.getByTestId('preset-row').last()
  await row.getByLabel('Name').fill('Employee IDs')
  await row.getByLabel('Pattern').fill('EMP-\\d{6}')
  await dlg.getByTestId('preset-save').click()
  await expect(dlg).toHaveCount(0)
  const saved = await win.evaluate(() =>
    window.papertidy.settings.get().then((s) => s.redactionPresets.map((p) => p.name))
  )
  expect(saved).toContain('Employee IDs')
  await panel.getByText('Employee IDs').click()
  await panel.getByTestId('redact-search').click()
  await expect(panel.getByTestId('redact-results-count')).toHaveText('2 found, 2 ticked')
})
