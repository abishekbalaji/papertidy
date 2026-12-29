import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { addImagePage, blankPdf, imagesToPdf, layoutImagePage } from '../../src/engine/pages/create'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { ImageInput, ImagePageOptions } from '../../src/shared/convert/convert'
import { jpegOrientation } from '../../src/shared/convert/exif'
import { openPdf, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const GEN = (f: string): Uint8Array => new Uint8Array(readFileSync(join(GENERATED_DIR, 'images', f)))
const STATIC = (f: string): Uint8Array =>
  new Uint8Array(readFileSync(join(__dirname, '../fixtures/images', f)))
const FIT: ImagePageOptions = { size: 'fit', margin: 0, autoOrient: false }

/** The page's colour at fractions (fx, fy) of its width and height (y down). */
function colorAt(bytes: Uint8Array, page: number, fx: number, fy: number): [number, number, number] {
  const p = openPdf(mupdf, bytes).loadPage(page)
  const [, , w, h] = p.getBounds()
  const s = 400 / Math.max(w, h)
  const pm = p.toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceRGB, false)
  const px = pm.getPixels()
  const x = Math.floor(fx * pm.getWidth())
  const y = Math.floor(fy * pm.getHeight())
  const i = (y * pm.getWidth() + x) * 3
  return [px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]
}
const isRed = ([r, g, b]: number[]): boolean => (r ?? 0) > 200 && (g ?? 0) < 60 && (b ?? 0) < 60
const isBlue = ([r, g, b]: number[]): boolean => (b ?? 0) > 200 && (r ?? 0) < 60 && (g ?? 0) < 60

function pageSize(bytes: Uint8Array, page = 0): [number, number] {
  const [x0, y0, x1, y1] = openPdf(mupdf, bytes).loadPage(page).getBounds()
  return [Math.round(x1 - x0), Math.round(y1 - y0)]
}

describe('images to PDF (M14, S65)', () => {
  it('every format MuPDF reads lands upright on its page', () => {
    for (const f of ['sample.png', 'sample.jpg', 'sample.bmp']) {
      const out = imagesToPdf([{ kind: 'encoded', bytes: GEN(f) }], FIT)
      expect(isRed(colorAt(out, 0, 0.05, 0.05)), f).toBe(true)
      expect(isBlue(colorAt(out, 0, 0.95, 0.95)), f).toBe(true)
    }
    for (const f of ['sample.tif', 'sample.gif', 'sample.jp2']) {
      const out = imagesToPdf([{ kind: 'encoded', bytes: STATIC(f) }], FIT)
      expect(isRed(colorAt(out, 0, 0.05, 0.05)), f).toBe(true)
      expect(colorAt(out, 0, 0.9, 0.9), f).toEqual([255, 255, 255])
    }
  })

  it('every EXIF orientation shows upright: red top-left, blue bottom-right, landscape', () => {
    for (const o of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const bytes = GEN(`exif-${o}.jpg`)
      expect(jpegOrientation(bytes)).toBe(o)
      const out = imagesToPdf([{ kind: 'encoded', bytes }], FIT)
      const [w, h] = pageSize(out)
      expect(w, `orientation ${o}`).toBeGreaterThan(h)
      expect(isRed(colorAt(out, 0, 0.08, 0.1)), `orientation ${o} red`).toBe(true)
      expect(isBlue(colorAt(out, 0, 0.92, 0.9)), `orientation ${o} blue`).toBe(true)
    }
  })

  it('interop file: a phone photo (EXIF 6), PNG, TIFF, GIF and JPEG 2000 on A4 with margins', () => {
    const out = imagesToPdf(
      [
        { kind: 'encoded', bytes: GEN('exif-6.jpg') },
        { kind: 'encoded', bytes: GEN('sample.png') },
        { kind: 'encoded', bytes: STATIC('sample.tif') },
        { kind: 'encoded', bytes: STATIC('sample.gif') },
        { kind: 'encoded', bytes: STATIC('sample.jp2') }
      ],
      { size: 'a4', margin: 36, autoOrient: true }
    )
    saveForInterop('m14-images.pdf', out)
    expect(openPdf(mupdf, out).countPages()).toBe(5)
  })

  it('JPEG and JPEG 2000 go in as they are', () => {
    const jpg = GEN('exif-6.jpg')
    const out = imagesToPdf([{ kind: 'encoded', bytes: jpg }], FIT)
    const im = openPdf(mupdf, out).findPage(0).get('Resources').get('XObject').get('Im0')
    expect(im.get('Filter').asName()).toBe('DCTDecode')
    expect(Buffer.from(im.readRawStream().asUint8Array()).equals(Buffer.from(jpg))).toBe(true)
    const jp2 = STATIC('sample.jp2')
    const out2 = imagesToPdf([{ kind: 'encoded', bytes: jp2 }], FIT)
    const im2 = openPdf(mupdf, out2).findPage(0).get('Resources').get('XObject').get('Im0')
    expect(im2.get('Filter').asName()).toBe('JPXDecode')
  })

  it('page sizes: the image at its resolution (150 dpi when it says none), or paper with margins and auto-orientation', () => {
    // 160 × 80 px at 150 dpi = 76.8 × 38.4 pt.
    expect(pageSize(imagesToPdf([{ kind: 'encoded', bytes: GEN('sample.png') }], FIT))).toEqual([77, 38])
    const a4 = imagesToPdf([{ kind: 'encoded', bytes: GEN('sample.png') }], {
      size: 'a4',
      margin: 36,
      autoOrient: true
    })
    expect(pageSize(a4)).toEqual([842, 595])
    const portrait = imagesToPdf([{ kind: 'encoded', bytes: GEN('sample.png') }], {
      size: 'letter',
      margin: 36,
      autoOrient: false
    })
    expect(pageSize(portrait)).toEqual([612, 792])
    // Fitted within the margins, centred.
    expect(layoutImagePage([200, 100], { size: 'letter', margin: 36, autoOrient: false })).toEqual({
      page: [612, 792],
      box: [36, 396 - 135, 540, 270]
    })
    expect(layoutImagePage([200, 100], { size: 'fit', margin: 10, autoOrient: true }).page).toEqual([
      220, 120
    ])
  })

  it('decoded pixels with transparency (WebP via Chromium) keep their alpha', () => {
    const rgba = new Uint8Array(4 * 4 * 4)
    for (let i = 0; i < rgba.length; i += 4) rgba.set([255, 0, 0, i < 32 ? 255 : 0], i)
    const input: ImageInput = { kind: 'pixels', width: 4, height: 4, rgba }
    const out = imagesToPdf([input], FIT)
    const im = openPdf(mupdf, out).findPage(0).get('Resources').get('XObject').get('Im0')
    expect(im.get('SMask').isNull()).toBe(false)
    expect(isRed(colorAt(out, 0, 0.5, 0.2))).toBe(true)
    expect(colorAt(out, 0, 0.5, 0.8)).toEqual([255, 255, 255])
    expect(() =>
      imagesToPdf([{ kind: 'pixels', width: 4, height: 4, rgba: rgba.subarray(4) }], FIT)
    ).toThrow()
  })

  it('WebP isn’t read by MuPDF (Chromium decodes it for PaperTidy)', () => {
    expect(() => imagesToPdf([{ kind: 'encoded', bytes: STATIC('sample.webp') }], FIT)).toThrow()
  })

  it('an image page inserted into a document; blank documents', () => {
    const doc = openPdf(mupdf, blankPdf('letter', false, 2))
    addImagePage(
      doc,
      { kind: 'encoded', bytes: GEN('sample.png') },
      { size: 'letter', margin: 36, autoOrient: false },
      1
    )
    expect(doc.countPages()).toBe(3)
    expect(doc.findPage(1).get('Resources').get('XObject').get('Im0').isNull()).toBe(false)
    expect(pageSize(blankPdf('a4', true, 3), 2)).toEqual([842, 595])
    expect(openPdf(mupdf, blankPdf('legal', false, 5)).countPages()).toBe(5)
  })
})
