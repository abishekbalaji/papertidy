import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import Tesseract from 'tesseract.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { analyzeSize } from '../../src/engine/optimize/analyze'
import { readPageContent } from '../../src/engine/content/page-content'
import { grayContent, grayOf } from '../../src/engine/optimize/gray'
import { LOSSLESS_WRITE, pruneUnusedResources } from '../../src/engine/optimize/lossless'
import { optimizeDocument } from '../../src/engine/optimize/optimize'
import { PRESETS, SIZE_CATEGORIES, type OptimizeOptions } from '../../src/shared/convert/optimize'
import { fixture } from '../support/fixtures'
import { openPdf, save, saveForInterop } from '../spikes/helpers'

const LANG = join(__dirname, '../../node_modules/@tesseract.js-data/eng/4.0.0_best_int')

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

function open(name: string): { doc: Mupdf.PDFDocument; size: number } {
  const f = fixture(name)
  const bytes = f.bytes()
  const doc = openPdf(mupdf, bytes)
  if (doc.needsPassword()) doc.authenticatePassword(f.userPassword ?? f.ownerPassword ?? '')
  return { doc, size: bytes.length }
}

const sum = (b: ReturnType<typeof analyzeSize>): number => SIZE_CATEGORIES.reduce((s, c) => s + b.bytes[c], 0)

describe('size breakdown (M12)', () => {
  it('adds up to the file size, every category at least zero', () => {
    for (const name of [
      'simple',
      'userPassword',
      'forms',
      'scanned',
      'bloated',
      'textFeatures',
      'signed',
      'attachments'
    ]) {
      const { doc, size } = open(name)
      const b = analyzeSize(doc, size)
      expect(sum(b), name).toBe(size)
      for (const c of SIZE_CATEGORIES) expect(b.bytes[c], `${name} ${c}`).toBeGreaterThanOrEqual(0)
    }
  })

  it('a scan is almost all images', () => {
    const { doc, size } = open('scanPhoto')
    const b = analyzeSize(doc, size)
    expect(b.images).toBe(3)
    expect(b.bytes.images / size).toBeGreaterThan(0.99)
  })

  it('sorts the bloated fixture: twelve images (a soft mask too), two fonts, metadata, content', () => {
    const { doc, size } = open('bloated')
    const b = analyzeSize(doc, size)
    expect(b.images).toBe(12)
    expect(b.fonts).toBe(2)
    expect(b.bytes.metadata).toBeGreaterThan(400)
    expect(b.bytes.content).toBeGreaterThan(300)
    expect(b.bytes.images / size).toBeGreaterThan(0.95)
  })

  it('fonts dominate a text document with embedded fonts', () => {
    const { doc, size } = open('nonLatinGenerated')
    const b = analyzeSize(doc, size)
    expect(b.fonts).toBeGreaterThan(0)
    expect(b.bytes.fonts).toBeGreaterThan(b.bytes.content)
  })

  it('works on files with object streams (dictionaries compressed together)', () => {
    const { doc } = open('bloated')
    const packed = save(doc, 'garbage=4,compress,objstms')
    const b = analyzeSize(openPdf(mupdf, packed), packed.length)
    expect(sum(b)).toBe(packed.length)
    expect(b.images).toBe(11) // the duplicate photo merged
    expect(b.bytes.images / packed.length).toBeGreaterThan(0.95)
  })
})

const CORPUS = [
  'simple',
  'mixedSizes',
  'rotatedCropped',
  'userPassword',
  'ownerRestricted',
  'forms',
  'formsExtra',
  'xfaHybrid',
  'contentEdit',
  'annotated',
  'foreignAnnots',
  'outline',
  'attachments',
  'scanned',
  'scanPhoto',
  'bloated',
  'secrets',
  'sanitize',
  'nonLatinGenerated',
  'vectorHeavy',
  'links',
  'organizer',
  'textFeatures',
  'signed',
  'signedAnnotated'
]

/** Every page rendered at 72 dpi with annotations and form fields, RGB. */
function renders(doc: Mupdf.PDFDocument): Uint8ClampedArray[] {
  const out: Uint8ClampedArray[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const pm = doc.loadPage(i).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true)
    out.push(new Uint8ClampedArray(pm.getPixels()))
    pm.destroy()
  }
  return out
}

function sameRenders(a: readonly Uint8ClampedArray[], b: readonly Uint8ClampedArray[]): boolean {
  return a.length === b.length && a.every((x, i) => Buffer.from(x).equals(Buffer.from(b[i] ?? [])))
}

function reopen(bytes: Uint8Array, name: string): Mupdf.PDFDocument {
  const doc = openPdf(mupdf, bytes)
  const f = fixture(name)
  if (doc.needsPassword()) doc.authenticatePassword(f.userPassword ?? f.ownerPassword ?? '')
  return doc
}

describe('lossless (M12)', () => {
  it('acceptance: unused resources removed and a lossless rewrite render every page of the corpus pixel for pixel', () => {
    const sizes: Record<string, [number, number]> = {}
    for (const name of CORPUS) {
      const { doc, size } = open(name)
      const before = renders(doc)
      pruneUnusedResources(doc)
      const out = save(doc, LOSSLESS_WRITE)
      sizes[name] = [size, out.length]
      expect(sameRenders(before, renders(reopen(out, name))), name).toBe(true)
    }
    process.stdout.write(`M12 lossless sizes ${JSON.stringify(sizes)}\n`)
  }, 120_000)

  it('the bloated fixture: unused font, graphics state and image gone; the duplicate photo merged', () => {
    const { doc, size } = open('bloated')
    const removed = pruneUnusedResources(doc)
    expect(removed).toBe(3)
    const page = doc.findPage(0).get('Resources')
    expect(page.get('Font', 'F9').isNull()).toBe(true)
    expect(page.get('ExtGState', 'GSUnused').isNull()).toBe(true)
    expect(page.get('XObject', 'Unused').isNull()).toBe(true)
    expect(page.get('Font', 'F1').isNull()).toBe(false)
    expect(page.get('ExtGState', 'GS1').isNull()).toBe(false)
    const out = save(doc, LOSSLESS_WRITE)
    saveForInterop('m12-lossless.pdf', out)
    const b = analyzeSize(openPdf(mupdf, out), out.length)
    // 12 images: the unused one is gone and the duplicate photo merged.
    expect(b.images).toBe(10)
    expect(out.length).toBeLessThan(size * 0.4)
  })

  it('a font dictionary shared by two pages keeps what either page uses', () => {
    const doc = new mupdf.PDFDocument()
    const f = (name: string): Mupdf.PDFObject => doc.addSimpleFont(new mupdf.Font(name))
    const fonts = doc.addObject({ F1: f('Helvetica'), F2: f('Courier'), F3: f('Times-Roman') })
    const res = (): Mupdf.PDFObject => doc.addObject({ Font: fonts })
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, res(), 'BT /F1 12 Tf 10 10 Td (a) Tj ET'))
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, res(), 'BT /F2 12 Tf 10 10 Td (b) Tj ET'))
    expect(pruneUnusedResources(doc)).toBe(1)
    const shared = doc.findPage(0).get('Resources').get('Font')
    expect(shared.get('F1').isNull()).toBe(false)
    expect(shared.get('F2').isNull()).toBe(false)
    expect(shared.get('F3').isNull()).toBe(true)
  })

  it('resources used by content that doesn’t parse are kept', () => {
    const doc = new mupdf.PDFDocument()
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const res = doc.addObject({ Font: { F1: font, F2: font } })
    // An unterminated string: the content can't be read, so nothing is known unused.
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, res, 'BT /F1 12 Tf 10 10 Td (oops Tj ET'))
    expect(pruneUnusedResources(doc)).toBe(0)
    expect(doc.findPage(0).get('Resources').get('Font').get('F2').isNull()).toBe(false)
  })

  it('a form’s and an appearance’s own resources are pruned by their own content', () => {
    const { doc } = open('bloated')
    const form = doc.findPage(1).get('Resources').get('XObject').get('Fm')
    form
      .get('Resources')
      .get('XObject')
      .put('Extra', doc.findPage(0).get('Resources').get('XObject').get('Photo'))
    const stamp = doc.findPage(1).get('Annots').get(0).get('AP').get('N')
    stamp
      .get('Resources')
      .get('XObject')
      .put('Extra', doc.findPage(0).get('Resources').get('XObject').get('Photo'))
    expect(pruneUnusedResources(doc)).toBe(5)
    expect(form.get('Resources').get('XObject').get('ImF').isNull()).toBe(false)
    expect(form.get('Resources').get('XObject').get('Extra').isNull()).toBe(true)
    expect(stamp.get('Resources').get('XObject').get('ImS').isNull()).toBe(false)
    expect(stamp.get('Resources').get('XObject').get('Extra').isNull()).toBe(true)
  })
})

function optimize(name: string, opts: OptimizeOptions): ReturnType<typeof optimizeDocument> {
  const f = fixture(name)
  return optimizeDocument(f.bytes(), f.userPassword ?? f.ownerPassword, opts)
}

/** Mean absolute difference (0–255) between two renders over a page-space box. */
function meanDiff(a: Uint8ClampedArray, b: Uint8ClampedArray, width: number, box: readonly number[]): number {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box
  let sum = 0
  let n = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * width + x) * 3 + c
        sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
        n++
      }
  return sum / n
}

describe('lossy images (M12)', () => {
  it('acceptance: the realistic scan shrinks by at least 70 % on Balanced and OCR still reads every page', async () => {
    const { bytes, report } = optimize('scanPhoto', { images: PRESETS.balanced, grayscale: false })
    saveForInterop('m12-balanced.pdf', bytes)
    const original = fixture('scanPhoto').bytes().length
    const pct = ((100 * bytes.length) / original).toFixed(1)
    process.stdout.write(`M12 Balanced scan-photo: ${original} -> ${bytes.length} (${pct} %)\n`)
    expect(report.smaller).toBe(true)
    expect(bytes.length / original).toBeLessThan(0.3)
    expect(report.images.downsampled).toBe(3)
    const worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      langPath: LANG,
      cacheMethod: 'none'
    })
    try {
      const doc = openPdf(mupdf, bytes)
      const lines = fixture('scanPhoto').expect?.['lines'] as string[]
      for (let p = 0; p < doc.countPages(); p++) {
        const s = 300 / 72
        const png = doc
          .loadPage(p)
          .toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceGray, false)
          .asPNG()
        const r = await worker.recognize(Buffer.from(png))
        expect(r.data.text, `page ${p + 1}`).toContain(lines[p] ?? '')
        expect(r.data.confidence, `page ${p + 1}`).toBeGreaterThan(85)
      }
    } finally {
      await worker.terminate()
    }
  }, 120_000)

  it('never larger: images already small are kept, and a second run finds nothing to gain', () => {
    const first = optimize('scanned', { images: PRESETS.balanced, grayscale: false })
    expect(first.report.images.skipped.notSmaller).toBe(2)
    expect(first.bytes.length).toBeLessThanOrEqual(fixture('scanned').bytes().length)
    const again = optimizeDocument(first.bytes, undefined, { images: PRESETS.balanced, grayscale: false })
    expect(again.report.smaller).toBe(false)
  })

  it('the bloated fixture on Balanced: each image kind handled as expected, and the pages still look the same', () => {
    const before = renders(open('bloated').doc)
    const { bytes, report } = optimize('bloated', { images: PRESETS.balanced, grayscale: false })
    saveForInterop('m12-bloated-balanced.pdf', bytes)
    expect(report.images.downsampled).toBe(1) // ImF (900 px over 3 in)
    expect(report.images.recompressed).toBe(2) // Photo (with its merged copy), Soft
    expect(report.images.skipped).toEqual({ indexed: 1, bilevel: 2, notSmaller: 2 })
    expect(report.resourcesRemoved).toBe(3)
    expect(report.smaller).toBe(true)
    const after = renders(openPdf(mupdf, bytes))
    const W = 612
    // Pages are 612 × 792 at 72 dpi; image boxes in page space (y down).
    const boxes: Record<string, [number, readonly number[]]> = {
      Photo: [0, [76, 100, 212, 188]],
      Cmyk: [0, [254, 88, 390, 188]],
      Soft: [0, [76, 232, 212, 368]],
      Indexed: [0, [424, 96, 516, 188]],
      Form: [1, [76, 452, 284, 588]]
    }
    for (const [k, [page, box]] of Object.entries(boxes)) {
      const d = meanDiff(
        before[page] ?? new Uint8ClampedArray(),
        after[page] ?? new Uint8ClampedArray(),
        W,
        box
      )
      expect(d, k).toBeLessThan(6)
    }
  })

  it('a soft mask is scaled with its image', () => {
    const { bytes, report } = optimize('bloated', {
      images: { downsampleAbove: 120, targetDpi: 75, jpegQuality: 75 },
      grayscale: false
    })
    expect(report.images.downsampled).toBeGreaterThanOrEqual(3)
    const soft = openPdf(mupdf, bytes).findPage(0).get('Resources').get('XObject').get('Soft')
    const mask = soft.get('SMask')
    expect(soft.get('Width').asNumber()).toBe(150)
    expect(mask.get('Width').asNumber()).toBe(150)
    expect(mask.get('Height').asNumber()).toBe(soft.get('Height').asNumber())
  })

  it('grayscale: no colour left in the page content (images, text, shapes)', () => {
    const { bytes, report } = optimize('bloated', { images: PRESETS.smallest, grayscale: true })
    saveForInterop('m12-smallest-gray.pdf', bytes)
    expect(report.images.grayed).toBeGreaterThanOrEqual(5)
    expect(report.colors.changed).toBeGreaterThanOrEqual(1) // the stencil's red fill
    const doc = openPdf(mupdf, bytes)
    for (let p = 0; p < doc.countPages(); p++) {
      // Without annotations: the stamp keeps its colour (it is a comment).
      const pm = doc.loadPage(p).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, false)
      const px = pm.getPixels()
      let colour = 0
      for (let i = 0; i < px.length; i += 3) {
        const r = px[i] ?? 0
        const g = px[i + 1] ?? 0
        const b = px[i + 2] ?? 0
        if (Math.max(r, g, b) - Math.min(r, g, b) > 6) colour++
      }
      expect(colour, `page ${p + 1}`).toBe(0)
    }
  })

  it('grayscale in lossless mode turns colours grey without JPEG', () => {
    const { bytes, report } = optimize('bloated', { images: null, grayscale: true })
    expect(report.images.recompressed).toBe(0)
    expect(report.images.downsampled).toBe(0)
    expect(report.images.grayed).toBeGreaterThanOrEqual(5)
    const x = openPdf(mupdf, bytes).findPage(0).get('Resources').get('XObject')
    expect(x.get('Photo').get('ColorSpace').asName()).toBe('DeviceGray')
    expect(x.get('Photo').get('Filter').asName()).toBe('FlateDecode')
  })

  it('encryption is kept', () => {
    const { bytes } = optimize('userPassword', { images: PRESETS.balanced, grayscale: false })
    const doc = openPdf(mupdf, bytes)
    expect(doc.needsPassword()).toBe(true)
    expect(doc.authenticatePassword(fixture('userPassword').userPassword ?? '')).toBeGreaterThan(0)
  })

  it('huge images: 8000 × 8000 and 12000 × 6000 drawn page-wide come down to 150 dpi', () => {
    const t0 = performance.now()
    const { bytes, report } = optimize('hugeImages', { images: PRESETS.balanced, grayscale: false })
    const ms = Math.round(performance.now() - t0)
    process.stdout.write(
      `M12 huge images: ${fixture('hugeImages').bytes().length} -> ${bytes.length} in ${ms} ms\n`
    )
    expect(report.images.downsampled).toBe(2)
    const x = openPdf(mupdf, bytes).findPage(0).get('Resources').get('XObject')
    let width = 0
    x.forEach((v) => {
      width = v.get('Width').asNumber()
    })
    expect(width).toBe(1275)
    expect(bytes.length).toBeLessThan(fixture('hugeImages').bytes().length / 20)
  }, 120_000)
})

describe('grayscale colours (M12)', () => {
  it('converts RGB and CMYK by luminance', () => {
    expect(grayOf('rgb', [1, 1, 1])).toBeCloseTo(1)
    expect(grayOf('rgb', [1, 0, 0])).toBeCloseTo(0.3)
    expect(grayOf('cmyk', [0, 0, 0, 1])).toBe(0)
    expect(grayOf('cmyk', [0, 0, 0, 0])).toBe(1)
  })

  it('rewrites rg, k, and sc in RGB spaces; leaves spot colours, counted', () => {
    const doc = new mupdf.PDFDocument()
    const tint = doc.addObject({
      FunctionType: 2,
      Domain: [0, 1],
      C0: [0, 0, 0, 0],
      C1: [0, 0.2, 1, 0],
      N: 1
    })
    const spot = [doc.newName('Separation'), doc.newName('Gold'), doc.newName('DeviceCMYK'), tint]
    const res = doc.addObject({ ColorSpace: { Spot: spot } })
    const content = [
      '1 0 0 rg 0 0 10 10 re f',
      '0 0 1 0 K 0 0 10 10 re S',
      '/DeviceRGB cs 0 1 0 sc 20 0 10 10 re f',
      '/Spot cs 1 sc 40 0 10 10 re f',
      'q 0 0 1 rg Q 60 0 10 10 re f'
    ].join('\n')
    doc.insertPage(-1, doc.addPage([0, 0, 100, 20], 0, res, content))
    const r = grayContent(doc)
    expect(r.changed).toBe(5)
    expect(r.kept).toBe(1)
    const text = new TextDecoder().decode(readPageContent(doc, 0).bytes)
    expect(text).toContain('0.3 g')
    expect(text).toContain('/DeviceGray cs')
    expect(text).toContain('/Spot cs')
    expect(text).not.toMatch(/\brg\b|\bk\b|\bK\b/)
  })
})
