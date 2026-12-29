import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import Tesseract from 'tesseract.js'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf, save, saveForInterop } from './helpers'

// M12 spikes: what MuPDF.js 1.28.1 can do for Optimize.
// S59 write options; S60 replacing an image with a smaller JPEG;
// S62 Balanced on a realistic scan (size, and OCR still reads it).

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function open(name: string): Mupdf.PDFDocument {
  const f = fixture(name)
  const doc = openPdf(mupdf, f.bytes())
  if (doc.needsPassword()) doc.authenticatePassword(f.userPassword ?? f.ownerPassword ?? '')
  return doc
}

/** Grey renders of every page at 72 dpi (and annotations), for exact comparison. */
function renders(doc: Mupdf.PDFDocument): Uint8ClampedArray[] {
  const out: Uint8ClampedArray[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const pm = doc.loadPage(i).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true)
    out.push(new Uint8ClampedArray(pm.getPixels()))
    pm.destroy()
  }
  return out
}

function maxDiff(a: readonly Uint8ClampedArray[], b: readonly Uint8ClampedArray[]): number {
  if (a.length !== b.length) return 999
  let d = 0
  for (const [i, x] of a.entries()) {
    const y = b[i]
    if (!y || y.length !== x.length) return 999
    for (let k = 0; k < x.length; k++) d = Math.max(d, Math.abs((x[k] ?? 0) - (y[k] ?? 0)))
  }
  return d
}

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
  'signed'
]

const OPTIONS = {
  compact: 'garbage=compact,compress',
  // "deduplicate" is level 3 (objects only); level 4 also merges identical streams.
  dedup: 'garbage=4,compress',
  all: 'garbage=4,compress,compress-fonts,compress-images,objstms',
  effort: 'garbage=4,compress,compress-fonts,compress-images,objstms,compression-effort=100'
} as const

describe('M12 spikes', () => {
  it('S59 write options: accepted, sizes, pixel-identical renders, encryption kept', () => {
    const table: Record<string, Record<string, number>> = {}
    for (const name of CORPUS) {
      const before = renders(open(name))
      const row: Record<string, number> = { original: fixture(name).bytes().length }
      for (const [k, opts] of Object.entries(OPTIONS)) {
        const out = save(open(name), opts)
        row[k] = out.length
        const again = openPdf(mupdf, out)
        if (again.needsPassword()) {
          row[`${k}Encrypted`] = 1
          again.authenticatePassword(fixture(name).userPassword ?? fixture(name).ownerPassword ?? '')
        }
        expect(maxDiff(before, renders(again)), `${name} ${k}`).toBe(0)
      }
      table[name] = row
    }
    log('S59 sizes', table)
    // Encryption: kept by default (the user-password fixture still needs its password).
    expect(table['userPassword']?.['allEncrypted']).toBe(1)
    // Deduplication merges the bloated fixture's duplicate photo.
    expect(table['bloated']?.['dedup'] ?? 0).toBeLessThan(table['bloated']?.['compact'] ?? 0)
  }, 300_000)

  it('S59b sanitize (content stream cleaning) is not pixel-identical-safe to assume: measured', () => {
    const results: Record<string, number> = {}
    for (const name of ['simple', 'textFeatures', 'contentEdit', 'vectorHeavy', 'bloated', 'forms']) {
      const before = renders(open(name))
      const out = save(open(name), `${OPTIONS.all},sanitize`)
      results[name] = maxDiff(before, renders(openPdf(mupdf, out)))
    }
    log('S59b sanitize max pixel diff', results)
  })

  it('S60 an image replaced by a smaller JPEG: every kind, orientation, soft mask, Decode, CMYK', () => {
    const doc = open('bloated')
    const before = renders(doc)
    const page = doc.findPage(0)
    const xobjects = page.get('Resources').get('XObject')
    const report: Record<string, unknown> = {}
    for (const name of ['Photo', 'Cmyk', 'Soft', 'Decoded']) {
      const ref = xobjects.get(name)
      const img = doc.loadImage(ref)
      const pm = img.toPixmap()
      const cs = pm.getColorSpace()
      const w = Math.round(img.getWidth() / 2)
      const h = Math.round(img.getHeight() / 2)
      // Downsample: draw the image into a smaller pixmap (MuPDF's smooth scaler).
      const small = new mupdf.Pixmap(cs ?? mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
      small.clear(255)
      const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, small)
      dev.fillImage(img, [w, 0, 0, h, 0, 0], 1)
      dev.close()
      // asJPEG writes RGB even from CMYK: CMYK stays CMYK, lossless (Flate on save).
      const cmyk = small.getNumberOfComponents() === 4
      const jpeg = cmyk ? new Uint8Array(small.getPixels()) : small.asJPEG(75)
      const rawBefore = ref.readRawStream().asUint8Array().length
      if (cmyk) {
        ref.writeStream(jpeg)
        ref.delete('Filter')
      } else {
        ref.writeRawStream(jpeg)
        ref.put('Filter', doc.newName('DCTDecode'))
      }
      ref.put('Width', w)
      ref.put('Height', h)
      ref.put('BitsPerComponent', 8)
      ref.delete('DecodeParms')
      ref.delete('Decode')
      // The soft mask is scaled to the same size.
      const sm = ref.get('SMask')
      if (sm.isIndirect()) {
        const mimg = doc.loadImage(sm)
        const mpm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, w, h], false)
        mpm.clear(0)
        const mdev = new mupdf.DrawDevice(mupdf.Matrix.identity, mpm)
        mdev.fillImage(mimg, [w, 0, 0, h, 0, 0], 1)
        mdev.close()
        sm.writeStream(new Uint8Array(mpm.getPixels()))
        sm.delete('Filter')
        sm.put('Width', w)
        sm.put('Height', h)
        report[`${name}MaskHasAlpha`] = img.getMask() !== null
      }
      report[name] = { cs: cs?.getName(), comps: pm.getNumberOfComponents(), rawBefore, jpeg: jpeg.length }
    }
    const out = save(doc, OPTIONS.all)
    saveForInterop('m12-spike-images.pdf', out)
    const after = renders(openPdf(mupdf, out))
    // Each image's area changes a little (half size, JPEG); measure the mean difference per region.
    const regions: Record<string, [number, number, number, number]> = {
      Photo: [72, 96, 216, 192],
      Cmyk: [250, 84, 394, 192],
      Soft: [72, 228, 216, 372],
      Decoded: [250, 260, 394, 332]
    }
    const b0 = before[0]
    const a0 = after[0]
    const W = 612
    const mean: Record<string, number> = {}
    for (const [k, [x0, y0, x1, y1]] of Object.entries(regions)) {
      let sum = 0
      let n = 0
      for (let y = y0 + 4; y < y1 - 4; y++)
        for (let x = x0 + 4; x < x1 - 4; x++)
          for (let c = 0; c < 3; c++) {
            const i = (y * W + x) * 3 + c
            sum += Math.abs((b0?.[i] ?? 0) - (a0?.[i] ?? 0))
            n++
          }
      mean[k] = sum / n
    }
    log('S60 images', report)
    log('S60 mean abs diff per image region (0-255)', mean)
    for (const v of Object.values(mean)) expect(v).toBeLessThan(12)
  })

  it('S62 Balanced on a realistic scan: 300 → 150 dpi, JPEG 75; size and OCR', async () => {
    const doc = open('scanPhoto')
    const original = fixture('scanPhoto').bytes().length
    const t0 = performance.now()
    for (let p = 0; p < doc.countPages(); p++) {
      const ref = doc.findPage(p).get('Resources').get('XObject').get('Im0')
      const img = doc.loadImage(ref)
      const w = Math.round(img.getWidth() / 2)
      const h = Math.round(img.getHeight() / 2)
      const small = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
      const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, small)
      dev.fillImage(img, [w, 0, 0, h, 0, 0], 1)
      dev.close()
      ref.writeRawStream(small.asJPEG(75))
      ref.put('Filter', doc.newName('DCTDecode'))
      ref.put('Width', w)
      ref.put('Height', h)
      ref.put('ColorSpace', doc.newName('DeviceRGB'))
      ref.delete('DecodeParms')
      small.destroy()
    }
    const out = save(doc, OPTIONS.all)
    const ms = performance.now() - t0
    saveForInterop('m12-spike-balanced.pdf', out)
    log('S62 sizes', { original, balanced: out.length, ratio: out.length / original, ms: Math.round(ms) })
    expect(out.length / original).toBeLessThan(0.3)
    // Still readable: OCR the optimized page 1 at 300 dpi.
    const worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      langPath: join(__dirname, '../../node_modules/@tesseract.js-data/eng/4.0.0_best_int'),
      cacheMethod: 'none'
    })
    try {
      const s = 300 / 72
      const png = openPdf(mupdf, out)
        .loadPage(0)
        .toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceGray, false)
        .asPNG()
      const r = await worker.recognize(Buffer.from(png))
      log('S62 OCR confidence', r.data.confidence)
      expect(r.data.text).toContain('Quarterly report for the north region')
      expect(r.data.text).toContain('Revenue grew by twelve percent this year')
    } finally {
      await worker.terminate()
    }
  }, 120_000)
})
