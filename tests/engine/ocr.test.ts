import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import Tesseract from 'tesseract.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { pagesWithoutText, renderForOcr, stretch, toRender, writeOcrResults } from '../../src/engine/text/ocr'
import { wordsFromBlocks, type OcrPage } from '../../src/shared/text/ocr'
import { saveOutput } from '../../src/engine/core/output'
import { fixture } from '../support/fixtures'
import { openPdf, renderRgb, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
let worker: Tesseract.Worker
const LANG = join(__dirname, '../../node_modules/@tesseract.js-data/eng/4.0.0_best_int')

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
  worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
    langPath: LANG,
    cacheMethod: 'none'
  })
  await worker.setParameters({ user_defined_dpi: '300' })
}, 60_000)
afterAll(async () => {
  await worker.terminate()
})

/** OCRs the given pages of `bytes` as the app does (render, recognize, write); returns the new file and the results. */
async function ocrDocument(
  bytes: Uint8Array,
  pages: readonly number[],
  opts: { contrast?: boolean; force?: boolean } = {}
): Promise<{ out: Uint8Array; results: OcrPage[] }> {
  const doc = openPdf(mupdf, bytes)
  const results: OcrPage[] = []
  let fontPdf = new Uint8Array()
  for (const p of pages) {
    const img = renderForOcr(doc.loadPage(p), { contrast: opts.contrast ?? false })
    const r = await worker.recognize(Buffer.from(img.png), { pdfTextOnly: true }, { blocks: true, pdf: true })
    if (fontPdf.length === 0) fontPdf = new Uint8Array(r.data.pdf ?? [])
    results.push({
      page: p,
      width: img.width,
      height: img.height,
      dpi: img.dpi,
      quarter: 0,
      skew: 0,
      words: wordsFromBlocks(r.data.blocks),
      confidence: r.data.confidence
    })
  }
  writeOcrResults(doc, results, fontPdf, opts.force ?? false)
  // As the job saves (saveOutput: a renumbering save of a fresh copy).
  return { out: saveOutput(doc), results }
}

/** The share of the first hit's box with ink under it in the page's own render. */
function inkUnder(doc: Mupdf.PDFDocument, page: number, needle: string): number {
  const p = doc.loadPage(page)
  const q = p.search(needle, null)[0]?.[0]
  if (!q) return 0
  const xs = [q[0], q[2], q[4], q[6]]
  const ys = [q[1], q[3], q[5], q[7]]
  const img = renderRgb(mupdf, p, { annots: false })
  let ink = 0
  let total = 0
  for (let y = Math.ceil(Math.min(...ys) - img.y0); y < Math.floor(Math.max(...ys) - img.y0); y++)
    for (let x = Math.ceil(Math.min(...xs) - img.x0); x < Math.floor(Math.max(...xs) - img.x0); x++) {
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue
      total++
      if ((img.px[(y * img.w + x) * img.n] ?? 255) < 128) ink++
    }
  return total === 0 ? 0 : ink / total
}

describe('OCR in the engine (M11)', () => {
  it('finds the pages with no text', () => {
    expect(pagesWithoutText(openPdf(mupdf, fixture('scanned').bytes()))).toEqual([0, 1])
    expect(pagesWithoutText(openPdf(mupdf, fixture('simple').bytes()))).toEqual([])
    // Another program's invisible text counts as text (only Force redo replaces it).
    expect(pagesWithoutText(openPdf(mupdf, fixture('scanWithLayer').bytes()))).toEqual([])
    expect(pagesWithoutText(openPdf(mupdf, fixture('textFeatures').bytes()))).toEqual([4])
  })

  it('acceptance: the scanned fixture becomes searchable; hits land on the words; copy returns the recognized text; the pages look the same', async () => {
    const src = fixture('scanned').bytes()
    const before = [0, 1].map((p) => renderRgb(mupdf, openPdf(mupdf, src).loadPage(p), { annots: false }))
    const { out, results } = await ocrDocument(src, [0, 1])
    saveForInterop('m11-ocr.pdf', out)
    const doc = openPdf(mupdf, out)
    const expected = (fixture('scanned').expect?.ocrText as string[] | undefined) ?? []
    expect(expected.length).toBe(2)
    // Searchable: each page's own heading is found on it.
    expect(doc.loadPage(0).search(expected[0] ?? '', null)).toHaveLength(1)
    expect(doc.loadPage(1).search(expected[1] ?? '', null)).toHaveLength(1)
    // Selection highlights the right words: the hit sits on the word's ink.
    for (const w of ['Scanned', 'pixels', 'quartz']) expect(inkUnder(doc, 0, w), w).toBeGreaterThan(0.08)
    // Copy returns the recognized text: the page text is Tesseract's words, in order.
    for (const [i, r] of results.entries()) {
      const copied = doc.loadPage(i).toStructuredText('').asText().replace(/\s+/g, ' ').trim()
      const recognized = r.words.map((w) => w.text).join(' ')
      expect(copied).toBe(recognized)
    }
    // The scanned image is untouched: the pages render exactly as before.
    for (const p of [0, 1]) {
      const after = renderRgb(mupdf, doc.loadPage(p), { annots: false })
      let diff = 0
      for (let i = 0; i < (before[p]?.px.length ?? 0); i++)
        diff = Math.max(diff, Math.abs((before[p]?.px[i] ?? 0) - (after.px[i] ?? 0)))
      expect(diff, `page ${p}`).toBe(0)
    }
    expect(pagesWithoutText(doc)).toEqual([])
  })

  it('contrast boost: faint ink on grey paper is recognized at least as well', async () => {
    const src = fixture('scanFaint').bytes()
    const plain = await ocrDocument(src, [0])
    const boosted = await ocrDocument(src, [0], { contrast: true })
    process.stdout.write(
      `OCR faint scan confidence: plain ${plain.results[0]?.confidence}, boosted ${boosted.results[0]?.confidence}\n`
    )
    expect(boosted.results[0]?.confidence ?? 0).toBeGreaterThanOrEqual(
      (plain.results[0]?.confidence ?? 0) - 2
    )
    const text = openPdf(mupdf, boosted.out).loadPage(0).toStructuredText('').asText()
    expect(text).toContain('Revenue grew by twelve percent this year')
  })

  it('force: another program’s invisible layer is replaced; without force it stays alongside', async () => {
    const src = fixture('scanWithLayer').bytes()
    const kept = openPdf(mupdf, (await ocrDocument(src, [0])).out)
      .loadPage(0)
      .toStructuredText('')
      .asText()
    expect(kept).toContain('OLD LAYER TEXT')
    expect(kept).toContain('Quarterly report')
    const replaced = openPdf(mupdf, (await ocrDocument(src, [0], { force: true })).out)
      .loadPage(0)
      .toStructuredText('')
      .asText()
    expect(replaced).not.toContain('OLD LAYER')
    expect(replaced).toContain('Quarterly report')
    // The scan image itself is untouched (it was emptied before the M12 fix to saveOutput).
    const image = (b: Uint8Array): Buffer =>
      Buffer.from(
        openPdf(mupdf, b)
          .loadPage(0)
          .toPixmap(mupdf.Matrix.scale(0.5, 0.5), mupdf.ColorSpace.DeviceRGB, false, false)
          .getPixels()
      )
    const forced = (await ocrDocument(src, [0], { force: true })).out
    expect(image(forced).equals(image(src))).toBe(true)
  })

  it('a page where nothing is recognized gets no layer', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    expect(
      writeOcrResults(
        doc,
        [{ page: 0, width: 100, height: 100, dpi: 300, quarter: 0, skew: 0, words: [], confidence: 0 }],
        new Uint8Array(),
        false
      )
    ).toBe(0)
  })
})

describe('OCR geometry and images (M11)', () => {
  it('maps recognized pixels back to the render through quarter turns', () => {
    const o = { width: 200, height: 100, skew: 0 }
    // The render's top-left corner, seen in each turned image.
    expect(toRender({ ...o, quarter: 0 })(0, 0)).toEqual([0, 0])
    // Turned 90° clockwise, the render's top-left is the turned image's top-right (x = height).
    expect(toRender({ ...o, quarter: 90 })(100, 0).map(Math.round)).toEqual([0, 0])
    expect(toRender({ ...o, quarter: 180 })(200, 100).map(Math.round)).toEqual([0, 0])
    expect(toRender({ ...o, quarter: 270 })(0, 200).map(Math.round)).toEqual([0, 0])
  })

  it('a small turn is undone about the centre', () => {
    const back = toRender({ width: 200, height: 100, quarter: 0, skew: Math.PI / 2 })
    // The centre stays put.
    expect(back(100, 50).map(Math.round)).toEqual([100, 50])
  })

  it('contrast stretch makes the paper white and the darkest ink black', () => {
    const px = new Uint8Array(1000)
    for (let i = 0; i < px.length; i++) px[i] = i < 100 ? 150 : 230
    stretch(px)
    expect(px[0]).toBe(0)
    expect(px[999]).toBe(255)
    // Sparse ink (0.5 %) on noisy paper: the ink goes black, the paper stays light.
    const page = new Uint8Array(10_000)
    for (let i = 0; i < page.length; i++) page[i] = i < 50 ? 150 : 226 + (i % 17)
    stretch(page)
    expect(page[0]).toBe(0)
    expect(Math.min(...page.subarray(50))).toBeGreaterThan(200)
    // An image with almost no range is left alone.
    const flat = new Uint8Array(100).fill(200)
    stretch(flat)
    expect(flat[0]).toBe(200)
  })
})
