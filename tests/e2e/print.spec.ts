import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type * as Mupdf from 'mupdf'
import { PRINT_MIX } from '../../scripts/fixtures/print'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { DEFAULT_PRINT, placePage, sheetSize } from '../../src/shared/pages/print'
import { ALL_PERMISSIONS, securityWriteOptions } from '../../src/shared/document/security'
import { fixture } from '../support/fixtures'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { launchApp, makeTempDir } from './launch'

// File > Print… (M17) end to end. PAPERTIDY_E2E_PRINT sends jobs to printToPDF
// (Chromium's print pipeline) and writes the options PaperTidy gives the printer.

let app: ElectronApplication
let win: Page
let out: string
let mupdf: typeof Mupdf

test.beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(path: string): Promise<void> {
  out = makeTempDir('papertidy-e2e-print-')
  app = await launchApp({ args: [path], env: { PAPERTIDY_E2E_PRINT: out } })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

/** The n-th printed job: its PDF and the options sent. */
async function job(n: number): Promise<{
  pdf: Mupdf.Document
  bytes: Buffer
  sent: { options: Record<string, unknown>; system: boolean }
}> {
  await expect.poll(() => existsSync(join(out, `print-${n}.json`)), { timeout: 30_000 }).toBe(true)
  const bytes = readFileSync(join(out, `print-${n}.pdf`))
  return {
    pdf: mupdf.Document.openDocument(bytes, 'application/pdf'),
    bytes,
    sent: JSON.parse(readFileSync(join(out, `print-${n}.json`), 'utf8')) as {
      options: Record<string, unknown>
      system: boolean
    }
  }
}

/** The colour at a point of a page of the printed PDF (sheet points). */
function colour(pdf: Mupdf.Document, page: number, x: number, y: number): number[] {
  const pm = pdf.loadPage(page).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true)
  const i = (Math.round(y) * pm.getWidth() + Math.round(x)) * 3
  const px = pm.getPixels()
  const c = [px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]
  pm.destroy()
  return c
}

/** Where a point of page 1 (Letter, fitted on Letter) lands on its sheet. */
function onSheet(x: number, y: number): [number, number] {
  const at = placePage({ width: 612, height: 792 }, sheetSize(DEFAULT_PRINT), DEFAULT_PRINT)
  return [at.x + x * at.scale, at.y + y * at.scale]
}
const centre = (r: readonly number[]): [number, number] =>
  onSheet(((r[0] ?? 0) + (r[2] ?? 0)) / 2, ((r[1] ?? 0) + (r[3] ?? 0)) / 2)

test(
  'a range with copies to the chosen printer: Letter sheets, the A4 page turned, vector',
  { tag: '@smoke' },
  async () => {
    await open(fixture('printMix').path)
    await menu('file-print')
    const dlg = win.getByTestId('print-dialog')
    await expect(dlg.getByTestId('print-printer')).toHaveValue('PaperTidy Test Printer')
    // The first page is Letter: Letter is suggested.
    await expect(dlg.getByTestId('print-paper')).toHaveValue('Letter')
    await dlg.getByTestId('print-printer').selectOption('Office Laser')
    await dlg.getByTestId('print-range').fill('2-3')
    await dlg.getByTestId('print-copies').fill('2')
    await dlg.getByTestId('print-collate').uncheck()
    // The preview shows the A4 landscape page turned onto the portrait sheet.
    await expect(dlg.getByTestId('print-preview-page')).toHaveAttribute('data-rotate', '90')
    await dlg.getByTestId('print-go').click()
    await expect(dlg).toHaveCount(0)

    const { pdf, bytes, sent } = await job(1)
    expect(sent).toMatchObject({
      system: false,
      options: { printer: 'Office Laser', copies: 2, collate: false, paper: 'Letter', grayscale: false }
    })
    expect(pdf.countPages()).toBe(2)
    for (let i = 0; i < 2; i++) {
      const [x0, y0, x1, y1] = pdf.loadPage(i).getBounds()
      expect([Math.round(x1 - x0), Math.round(y1 - y0)]).toEqual([612, 792])
    }
    // Text went to the printer as outlines (vector): nothing to extract, no images.
    const text = pdf.loadPage(0).toStructuredText('preserve-whitespace').asText()
    expect(text).toBe('')
    expect(bytes.toString('latin1')).not.toMatch(/\/Subtype\s*\/Image/)
    await expect(win.getByText('Sent 2 pages to the printer')).toBeVisible()
    pdf.destroy()
  }
)

test('comments and form fields on and off; the no-Print note never; grayscale; print as image', async () => {
  await open(fixture('printMix').path)
  const print = async (set: (dlg: ReturnType<Page['getByTestId']>) => Promise<void>): Promise<void> => {
    await menu('file-print')
    const dlg = win.getByTestId('print-dialog')
    await dlg.getByTestId('print-pages-current').check()
    await set(dlg)
    await dlg.getByTestId('print-go').click()
    await expect(dlg).toHaveCount(0)
  }
  await print(() => Promise.resolve())
  const all = await job(1)
  const [hx, hy] = centre(PRINT_MIX.highlight)
  const [nx, ny] = centre(PRINT_MIX.note)
  expect(colour(all.pdf, 0, hx, hy)).toEqual([255, 255, 0])
  expect(colour(all.pdf, 0, nx, ny)).toEqual([255, 255, 255])

  await print(async (dlg) => {
    await dlg.getByTestId('print-annotations').uncheck()
  })
  const plain = await job(2)
  expect(colour(plain.pdf, 0, hx, hy)).not.toEqual([255, 255, 0])
  expect(plain.sent.options).toMatchObject({ annotations: false, forms: true })

  // Options are remembered for the session: comments stay off unless turned back on.
  await print(async (dlg) => {
    await expect(dlg.getByTestId('print-annotations')).not.toBeChecked()
    await dlg.getByTestId('print-annotations').check()
    await dlg.getByTestId('print-grayscale').check()
  })
  const gray = await job(3)
  const [r, g, b] = colour(gray.pdf, 0, hx, hy)
  expect(Math.max(r ?? 0, g ?? 0, b ?? 0) - Math.min(r ?? 0, g ?? 0, b ?? 0)).toBeLessThanOrEqual(3)
  expect(gray.sent.options).toMatchObject({ grayscale: true })
  expect(gray.bytes.toString('latin1')).not.toMatch(/\/Subtype\s*\/Image/)

  await print(async (dlg) => {
    await dlg.getByTestId('print-grayscale').uncheck()
    await dlg.getByTestId('print-asImage').check()
    await expect(dlg.getByTestId('print-dpi')).toHaveValue('300')
  })
  const image = await job(4)
  expect(image.bytes.toString('latin1')).toMatch(/\/Subtype\s*\/Image/)
  expect(colour(image.pdf, 0, hx, hy)).toEqual([255, 255, 0])
})

test('a document that doesn’t allow printing can’t print; low resolution only prints pictures', async () => {
  await open(fixture('ownerRestricted').path)
  await menu('file-print')
  const dlg = win.getByTestId('print-dialog')
  await expect(dlg.getByTestId('print-not-allowed')).toBeVisible()
  await expect(dlg.getByTestId('print-go')).toBeDisabled()
  await app.close()

  // Low resolution only: built with M13's own write options.
  const src = mupdf.Document.openDocument(fixture('printMix').bytes(), 'application/pdf').asPDF()
  if (!src) throw new Error('pdf')
  const options = securityWriteOptions({
    kind: 'password',
    method: 'aes-256',
    openPassword: null,
    permissionsPassword: 'folio-owner',
    permissions: { ...ALL_PERMISSIONS, print: 'low' }
  })
  const path = join(makeTempDir('papertidy-e2e-lowres-'), 'low-res.pdf')
  writeFileSync(path, src.saveToBuffer(options).asUint8Array())
  src.destroy()
  await open(path)
  await menu('file-print')
  await expect(win.getByTestId('print-low-res')).toBeVisible()
  await win.getByTestId('print-pages-current').check()
  await win.getByTestId('print-go').click()
  const low = await job(1)
  expect(low.bytes.toString('latin1')).toMatch(/\/Subtype\s*\/Image/)
  await expect(
    win.getByText('This document allows only low-resolution printing', { exact: false })
  ).toBeVisible()
  low.pdf.destroy()
})

test('a bad range is refused; Esc closes; the system dialog route is passed on', async () => {
  await open(fixture('printMix').path)
  await menu('file-print')
  const dlg = win.getByTestId('print-dialog')
  await dlg.getByTestId('print-range').fill('2-9')
  await expect(dlg.getByTestId('print-range-problem')).toBeVisible()
  await expect(dlg.getByTestId('print-go')).toBeDisabled()
  await dlg.getByTestId('print-range').fill('1-3')
  await dlg.getByTestId('print-system').click()
  const sys = await job(1)
  expect(sys.sent.system).toBe(true)
  expect(sys.pdf.countPages()).toBe(3)
  // The whole fixture as printed (through printToPDF), for the interop check.
  mkdirSync(join(GENERATED_DIR, 'spikes'), { recursive: true })
  writeFileSync(join(GENERATED_DIR, 'spikes', 'm17-print.pdf'), sys.bytes)
  await menu('file-print')
  await win.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
})
