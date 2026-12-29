import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { contains, countInRect, isDark, openPdf, renderRgb, save, saveForInterop } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

// S3: MuPDF generates appearance streams for annotations it creates, so they
// render the same in other viewers.
describe('S3 annotation appearance streams', () => {
  it('every created annotation type has /AP /N after save and reopen, and renders', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const page = doc.loadPage(0)
    const make: [Mupdf.PDFAnnotationType, (a: Mupdf.PDFAnnotation) => void][] = [
      [
        'Highlight',
        (a) => {
          a.setQuadPoints(page.search('Hello Folio', '')[0] ?? [])
        }
      ],
      [
        'Underline',
        (a) => {
          a.setQuadPoints(page.search('quick brown', '')[0] ?? [])
        }
      ],
      [
        'StrikeOut',
        (a) => {
          a.setQuadPoints(page.search('lazy dog', '')[0] ?? [])
        }
      ],
      [
        'Squiggly',
        (a) => {
          a.setQuadPoints(page.search('jumps', '')[0] ?? [])
        }
      ],
      [
        'Ink',
        (a) => {
          a.setInkList([
            [
              [100, 300],
              [160, 260],
              [220, 320]
            ]
          ])
          a.setColor([0, 0, 1])
          a.setBorderWidth(3)
        }
      ],
      [
        'Square',
        (a) => {
          a.setRect([300, 300, 400, 380])
          a.setColor([1, 0, 0])
          a.setBorderWidth(2)
        }
      ],
      [
        'Circle',
        (a) => {
          a.setRect([420, 300, 520, 380])
          a.setColor([0, 0.6, 0])
        }
      ],
      [
        'Line',
        (a) => {
          a.setLine([100, 450], [300, 500])
          a.setLineEndingStyles('None', 'ClosedArrow')
          a.setColor([0, 0, 0])
        }
      ],
      [
        'PolyLine',
        (a) => {
          a.setVertices([
            [100, 550],
            [150, 520],
            [200, 560]
          ])
          a.setColor([0.5, 0, 0.5])
        }
      ],
      [
        'Polygon',
        (a) => {
          a.setVertices([
            [300, 550],
            [350, 520],
            [400, 560]
          ])
          a.setColor([0, 0.5, 0.5])
        }
      ],
      [
        'FreeText',
        (a) => {
          a.setRect([72, 600, 300, 640])
          a.setContents('Free text')
          a.setDefaultAppearance('Helv', 14, [0, 0, 0])
        }
      ],
      [
        'Text',
        (a) => {
          a.setRect([500, 100, 520, 120])
          a.setContents('Note')
        }
      ],
      [
        'Stamp',
        (a) => {
          a.setRect([350, 650, 550, 710])
          a.setIcon('Approved')
        }
      ]
    ]
    for (const [type, setup] of make) {
      const a = page.createAnnotation(type)
      setup(a)
      a.setAuthor('PaperTidy spike')
      a.update()
    }
    const bytes = save(doc, 'compress,garbage')
    saveForInterop('s3-annotations.pdf', bytes)

    const reopened = openPdf(mupdf, bytes).loadPage(0)
    const annots = reopened.getAnnotations()
    expect(annots.map((a) => a.getType())).toEqual(make.map(([t]) => t))
    const withAnnots = renderRgb(mupdf, reopened)
    const without = renderRgb(mupdf, reopened, { annots: false })
    for (const a of annots) {
      const ap = a.getObject().get('AP').get('N')
      expect(ap.isStream(), `${a.getType()} has /AP /N`).toBe(true)
      // Some pixel inside the annotation's rect differs when annotations are drawn.
      const rect = a.getBounds()
      let differs = false
      const [x0, y0, x1, y1] = rect.map(Math.round) as [number, number, number, number]
      for (let y = Math.max(0, y0); y < Math.min(withAnnots.h, y1) && !differs; y++) {
        for (let x = Math.max(0, x0); x < Math.min(withAnnots.w, x1); x++) {
          const i = (y * withAnnots.w + x) * 3
          if (withAnnots.px[i] !== without.px[i] || withAnnots.px[i + 2] !== without.px[i + 2]) {
            differs = true
            break
          }
        }
      }
      expect(differs, `${a.getType()} renders`).toBe(true)
    }
  })
})

// S4: redaction removes the content itself: text, image pixels, vector art.
describe('S4 redaction apply', () => {
  it('removes text, image pixels and covered vector art; keeps the rest', () => {
    const f = fixture('secrets')
    const secrets = f.secrets ?? []
    const rectOf = (kind: string): Mupdf.Rect => {
      const s = secrets.find((x) => x.kind === kind)
      if (!s?.rect) throw new Error(kind)
      return s.rect
    }
    const doc = openPdf(mupdf, f.bytes())
    const page0 = doc.loadPage(0)
    const page1 = doc.loadPage(1)

    const imageBefore = firstImagePixels(doc, 1)

    // Pad text rects slightly: search quads hug the glyphs.
    const pad = ([x0, y0, x1, y1]: Mupdf.Rect, p = 2): Mupdf.Rect => [x0 - p, y0 - p, x1 + p, y1 + p]
    for (const [page, rect] of [
      [page0, pad(rectOf('text'))],
      [page0, pad(rectOf('hidden-text'))],
      [page0, pad(rectOf('vector'))],
      [page1, leftHalf(rectOf('image-pixels'))]
    ] as const) {
      const r = page.createAnnotation('Redact')
      r.setRect(rect)
      r.update()
    }
    // black boxes off, so a render shows whether content is really gone.
    for (const p of [page0, page1]) {
      p.applyRedactions(
        false,
        mupdf.PDFPage.REDACT_IMAGE_PIXELS,
        mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED,
        mupdf.PDFPage.REDACT_TEXT_REMOVE
      )
    }

    // Full rewrite with garbage collection, decompressed so we can grep the bytes.
    const out = save(doc, 'garbage=compact,decompress')
    saveForInterop('s4-redacted.pdf', save(doc, 'garbage=compact,compress'))
    const after = openPdf(mupdf, out)
    const text0 = after.loadPage(0).toStructuredText('').asText()

    for (const s of ['SECRET-ALPHA-7731', 'SECRET-HIDDEN-5520']) {
      expect(text0, `${s} gone from extracted text`).not.toContain(s)
      expect(contains(out, s), `${s} gone from raw bytes`).toBe(false)
    }
    expect(text0).toContain('This line stays.')
    expect(text0).toContain('Account holder:')

    // Vector box: no red pixels left where it was.
    const img0 = renderRgb(mupdf, after.loadPage(0))
    const red = countInRect(img0, rectOf('vector'), (r, g, b) => r > 150 && g < 80 && b < 80)
    expect(red.hits).toBe(0)

    // Image, partially redacted: the left half's pixels are gone from the image
    // data itself; the right half is untouched.
    const imageAfter = firstImagePixels(after, 1)
    expect(imageAfter.w).toBe(imageBefore.w)
    const half = imageBefore.w / 2
    expect(darkPixels(imageBefore, 0, half)).toBeGreaterThan(100)
    expect(darkPixels(imageAfter, 0, half - 2)).toBe(0)
    expect(darkPixels(imageAfter, half + 2, imageAfter.w)).toBe(
      darkPixels(imageBefore, half + 2, imageBefore.w)
    )
    const img1 = renderRgb(mupdf, after.loadPage(1))
    expect(countInRect(img1, leftHalf(rectOf('image-pixels')), isDark).hits).toBe(0)
  })
})

/** Decodes the first image XObject on a page. */
function firstImagePixels(
  doc: Mupdf.PDFDocument,
  page: number
): { px: Uint8ClampedArray; w: number; h: number; n: number } {
  let ref: Mupdf.PDFObject | undefined
  doc
    .findPage(page)
    .get('Resources')
    .get('XObject')
    .forEach((v) => {
      if (!ref && v.get('Subtype').asName() === 'Image') ref = v
    })
  if (!ref) throw new Error('no image')
  const pm = doc.loadImage(ref).toPixmap()
  return {
    px: new Uint8ClampedArray(pm.getPixels()),
    w: pm.getWidth(),
    h: pm.getHeight(),
    n: pm.getNumberOfComponents()
  }
}

function darkPixels(
  img: { px: Uint8ClampedArray; w: number; h: number; n: number },
  x0: number,
  x1: number
): number {
  let dark = 0
  for (let y = 0; y < img.h; y++) {
    for (let x = Math.ceil(x0); x < Math.floor(x1); x++)
      if ((img.px[(y * img.w + x) * img.n] ?? 255) < 100) dark++
  }
  return dark
}

function leftHalf([x0, y0, x1, y1]: Mupdf.Rect): Mupdf.Rect {
  return [x0, y0, (x0 + x1) / 2, y1]
}
