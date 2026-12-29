import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type * as Mupdf from 'mupdf'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { printPage } from '../../src/engine/pages/print'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// Main's print path (M17): pages in, sheets laid out, printed through
// Chromium. PAPERTIDY_E2E_PRINT sends the job to printToPDF and writes the
// options it would have given the printer.

test('pages go in, sheets come out on the paper, laid out and vector; Cancel stops a job', async () => {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
  const doc = mupdf.Document.openDocument(fixture('printMix').bytes(), 'application/pdf').asPDF()
  if (!doc) throw new Error('pdf')
  const pages = [0, 1, 2].map((i) => {
    const p = doc.loadPage(i) as Mupdf.PDFPage
    const out = printPage(p, { annotations: true, forms: true, grayscale: false, dpi: null })
    p.destroy()
    if (out.kind !== 'svg') throw new Error('svg')
    return out
  })
  doc.destroy()

  const out = makeTempDir('papertidy-e2e-print-')
  const app = await launchApp({ env: { PAPERTIDY_E2E_PRINT: out } })
  const win = await app.firstWindow()
  await win.waitForFunction(() => 'papertidy' in window)
  const printers = await win.evaluate(() => window.papertidy.print.printers())
  expect(printers.find((p) => p.isDefault)?.name).toBe('PaperTidy Test Printer')

  const result = await win.evaluate(async (ps) => {
    const job = await window.papertidy.print.begin()
    for (const [i, p] of ps.entries())
      await window.papertidy.print.page(job, i, 'svg', p.svg, p.width, p.height)
    return window.papertidy.print.run(
      job,
      {
        printer: 'Office Laser',
        copies: 2,
        collate: false,
        paper: 'Letter',
        landscape: false,
        scale: { mode: 'fit' },
        autoRotate: true,
        center: true,
        annotations: true,
        forms: true,
        grayscale: true,
        asImage: false,
        dpi: 300
      },
      false
    )
  }, pages)
  expect(result).toEqual({ ok: true })
  const sent = JSON.parse(readFileSync(join(out, 'print-1.json'), 'utf8')) as {
    options: Record<string, unknown>
    system: boolean
  }
  expect(sent).toMatchObject({
    system: false,
    options: { printer: 'Office Laser', copies: 2, collate: false, grayscale: true }
  })
  const pdf = mupdf.Document.openDocument(readFileSync(join(out, 'print-1.pdf')), 'application/pdf')
  expect(pdf.countPages()).toBe(3)
  for (let i = 0; i < 3; i++) {
    const [x0, y0, x1, y1] = pdf.loadPage(i).getBounds()
    expect([Math.round(x1 - x0), Math.round(y1 - y0)]).toEqual([612, 792])
  }
  expect(readFileSync(join(out, 'print-1.pdf')).toString('latin1')).not.toMatch(/\/Subtype\s*\/Image/)
  pdf.destroy()

  // A cancelled job prints nothing.
  const first = pages[0]
  if (!first) throw new Error('page')
  const cancelled = await win.evaluate(async (p) => {
    const job = await window.papertidy.print.begin()
    await window.papertidy.print.page(job, 0, 'svg', p.svg, p.width, p.height)
    await window.papertidy.print.cancel(job)
    return window.papertidy.print.run(job, { paper: 'Letter' } as never, false)
  }, first)
  expect(cancelled.ok).toBe(false)
  expect(readdirSync(out).filter((f) => f.endsWith('.pdf'))).toEqual(['print-1.pdf'])
  await app.close()
})
