import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import Tesseract from 'tesseract.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import {
  graftOcrFont,
  ocrLayerCount,
  removeTextLayers,
  renderForOcr,
  writeOcrLayer
} from '../../src/engine/text/ocr'
import { wordsFromBlocks, type OcrPage, type OcrWord } from '../../src/shared/text/ocr'
import { fixture } from '../support/fixtures'
import { openPdf, renderRgb, save, saveForInterop } from './helpers'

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

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

const LINES = [
  'Quarterly report for the north region',
  'Revenue grew by twelve percent this year',
  'Contact the finance team for details'
]

/** Recognizes a PNG; the words with their line's baseline, and the text-only PDF (for the font). */
async function recognize(
  png: Uint8Array,
  opts: Partial<Tesseract.RecognizeOptions> = {}
): Promise<{ words: OcrWord[]; confidence: number; pdf: Uint8Array; skew: number }> {
  const r = await worker.recognize(
    Buffer.from(png),
    { pdfTextOnly: true, ...opts },
    { blocks: true, pdf: true }
  )
  const words = wordsFromBlocks(r.data.blocks)
  return {
    words,
    confidence: r.data.confidence,
    pdf: new Uint8Array(r.data.pdf ?? []),
    skew: r.data.rotateRadians ?? 0
  }
}

/** OCRs page 0 of `bytes` and writes the layer; returns the new document and what was recognized. */
async function ocr(
  bytes: Uint8Array,
  opts: { contrast?: boolean; rotateAuto?: boolean; quarter?: 0 | 90 | 180 | 270 } = {}
): Promise<{ doc: Mupdf.PDFDocument; page: OcrPage }> {
  const doc = openPdf(mupdf, bytes)
  const img = renderForOcr(doc.loadPage(0), { contrast: opts.contrast ?? false })
  const r = await recognize(img.png, opts.rotateAuto ? { rotateAuto: true } : {})
  const page: OcrPage = {
    page: 0,
    width: img.width,
    height: img.height,
    dpi: img.dpi,
    quarter: opts.quarter ?? 0,
    skew: r.skew,
    words: r.words,
    confidence: r.confidence
  }
  writeOcrLayer(doc, 0, page, graftOcrFont(doc, r.pdf))
  return { doc: openPdf(mupdf, save(doc, 'garbage,compress')), page }
}

/** The share of a search hit's box that has ink under it in the page's own render (the layer lands on the words). */
function inkUnder(doc: Mupdf.PDFDocument, needle: string): number {
  const page = doc.loadPage(0)
  const hits = page.search(needle, null)
  const q = hits[0]?.[0]
  if (!q) return 0
  const xs = [q[0], q[2], q[4], q[6]]
  const ys = [q[1], q[3], q[5], q[7]]
  const img = renderRgb(mupdf, page, { annots: false })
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

const pageText = (doc: Mupdf.PDFDocument): string => doc.loadPage(0).toStructuredText('').asText()

describe('M11 spikes', () => {
  it('S54 the text layer from word boxes: searchable, on the words, copyable, the page looks the same', async () => {
    const src = fixture('scan300').bytes()
    const before = renderRgb(mupdf, openPdf(mupdf, src).loadPage(0), { annots: false })
    const t0 = performance.now()
    const { doc, page } = await ocr(src)
    log(
      'S54 words',
      page.words.length,
      'confidence',
      page.confidence,
      'ms',
      Math.round(performance.now() - t0)
    )
    const text = pageText(doc)
    for (const l of LINES) expect(text, l).toContain(l)
    for (const w of ['Quarterly', 'twelve', 'finance']) {
      const ink = inkUnder(doc, w)
      log('S54 ink under', w, ink.toFixed(2))
      expect(ink, w).toBeGreaterThan(0.08)
    }
    // The page looks exactly as before: the layer is invisible.
    const after = renderRgb(mupdf, doc.loadPage(0), { annots: false })
    let diff = 0
    for (let i = 0; i < before.px.length; i++)
      diff = Math.max(diff, Math.abs((before.px[i] ?? 0) - (after.px[i] ?? 0)))
    expect(diff).toBe(0)
    expect(ocrLayerCount(doc, 0)).toBe(1)
    saveForInterop('m11-spike-ocr.pdf', save(doc, 'garbage,compress'))

    // A page stored sideways and shown upright by /Rotate 90.
    const rot = await ocr(fixture('scanRotatePage').bytes())
    for (const l of LINES) expect(pageText(rot.doc), l).toContain(l)
    expect(inkUnder(rot.doc, 'finance')).toBeGreaterThan(0.08)
  })

  it('S55 deskew: rotateAuto straightens the scan; the words are placed back at their tilt', async () => {
    const plain = await ocr(fixture('scanSkewed').bytes())
    const straight = await ocr(fixture('scanSkewed').bytes(), { rotateAuto: true })
    log(
      'S55 skew radians',
      straight.page.skew,
      'confidence',
      plain.page.confidence,
      '→',
      straight.page.confidence
    )
    expect(Math.abs(straight.page.skew)).toBeGreaterThan(0.03)
    for (const l of LINES) expect(pageText(straight.doc), l).toContain(l)
    for (const w of ['Quarterly', 'finance']) {
      const ink = inkUnder(straight.doc, w)
      log('S55 ink under', w, ink.toFixed(2))
      expect(ink, w).toBeGreaterThan(0.08)
    }
  })

  it('S56 auto-rotate: an upside-down page scores low; the half turn recognizes it and lands on the words', async () => {
    const first = await ocr(fixture('scanUpsideDown').bytes())
    log('S56 upright attempt confidence', first.page.confidence)
    expect(first.page.confidence).toBeLessThan(50)
    // The image turned a half turn, then recognized.
    const doc = openPdf(mupdf, fixture('scanUpsideDown').bytes())
    const page0 = doc.loadPage(0)
    const s = 300 / 72
    const r = await recognize(renderForOcr(page0, { quarter: 180 }).png)
    log('S56 half-turn confidence', r.confidence)
    expect(r.confidence).toBeGreaterThan(80)
    const img = renderForOcr(page0)
    const ocrPage: OcrPage = {
      page: 0,
      width: img.width,
      height: img.height,
      dpi: 300,
      quarter: 180,
      skew: 0,
      words: r.words,
      confidence: r.confidence
    }
    writeOcrLayer(doc, 0, ocrPage, graftOcrFont(doc, r.pdf))
    const re = openPdf(mupdf, save(doc, 'garbage,compress'))
    for (const l of LINES) expect(pageText(re), l).toContain(l)
    expect(inkUnder(re, 'finance')).toBeGreaterThan(0.08)

    // A quarter turn: a scan lying on its side (no /Rotate), recognized after turning it upright.
    const side = openPdf(mupdf, fixture('scan300').bytes())
    const sideImg = side
      .loadPage(0)
      .toPixmap(
        mupdf.Matrix.concat(mupdf.Matrix.scale(s, s), mupdf.Matrix.rotate(90)),
        mupdf.ColorSpace.DeviceGray,
        false,
        false
      )
    const lying = new mupdf.PDFDocument()
    lying.insertPage(
      -1,
      lying.addPage(
        [0, 0, 792, 612],
        0,
        lying.addObject({ XObject: { Im0: lying.addImage(new mupdf.Image(sideImg)) } }),
        'q 792 0 0 612 0 0 cm /Im0 Do Q'
      )
    )
    const lyingBytes = save(lying, 'compress')
    const tries: [0 | 90 | 180 | 270, number][] = []
    for (const q of [0, 90, 180, 270] as const) {
      const d = openPdf(mupdf, lyingBytes)
      const im = renderForOcr(d.loadPage(0), { quarter: q })
      tries.push([q, (await recognize(im.png)).confidence])
    }
    log('S56 lying on its side: confidence per quarter turn', tries)
    const best = tries.reduce((a, b) => (b[1] > a[1] ? b : a))
    const ld = openPdf(mupdf, lyingBytes)
    const im = renderForOcr(ld.loadPage(0), { quarter: best[0] })
    const rr = await recognize(im.png)
    writeOcrLayer(
      ld,
      0,
      {
        page: 0,
        width: im.width,
        height: im.height,
        dpi: 300,
        quarter: best[0],
        skew: 0,
        words: rr.words,
        confidence: rr.confidence
      },
      graftOcrFont(ld, rr.pdf)
    )
    const lre = openPdf(mupdf, save(ld, 'garbage,compress'))
    for (const l of LINES) expect(pageText(lre), l).toContain(l)
    expect(inkUnder(lre, 'finance')).toBeGreaterThan(0.08)
  })

  it('S57 force redo: another program’s invisible text and PaperTidy’s own layer are removed, then replaced', async () => {
    const doc = openPdf(mupdf, fixture('scanWithLayer').bytes())
    expect(pageText(doc)).toContain('OLD LAYER TEXT')
    expect(removeTextLayers(doc, 0)).toBe(1)
    const cleaned = save(doc, 'garbage,compress')
    expect(pageText(openPdf(mupdf, cleaned)).trim()).toBe('')
    const { doc: redone } = await ocr(cleaned)
    expect(pageText(redone)).not.toContain('OLD LAYER')
    for (const l of LINES) expect(pageText(redone), l).toContain(l)
    // PaperTidy's own layer comes out too, with its resource entry.
    expect(removeTextLayers(redone, 0)).toBe(1)
    const again = openPdf(mupdf, save(redone, 'garbage,compress'))
    expect(pageText(again).trim()).toBe('')
    expect(ocrLayerCount(again, 0)).toBe(0)
  })

  it('S58 speed: pages per second with one worker and with a scheduler of four', async () => {
    const img = renderForOcr(openPdf(mupdf, fixture('scan300').bytes()).loadPage(0)).png
    const pages = 8
    let t0 = performance.now()
    for (let i = 0; i < pages; i++) await worker.recognize(Buffer.from(img))
    const one = performance.now() - t0
    const scheduler = Tesseract.createScheduler()
    const workers = await Promise.all(
      [0, 1, 2, 3].map(() =>
        Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, { langPath: LANG, cacheMethod: 'none' })
      )
    )
    for (const w of workers) scheduler.addWorker(w)
    t0 = performance.now()
    await Promise.all(Array.from({ length: pages }, () => scheduler.addJob('recognize', Buffer.from(img))))
    const four = performance.now() - t0
    await scheduler.terminate()
    log('S58 8 pages: one worker', Math.round(one), 'ms; four', Math.round(four), 'ms')
    // GitHub's shared machines are too uneven to compare the two.
    if (!process.env['CI']) expect(four).toBeLessThan(one)
  }, 120_000)
})
