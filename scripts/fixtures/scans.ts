import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { DocBuilder, pdfString } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Scans for OCR (M11): text pages rasterized at 300 dpi, turned, upside
 * down, faint, or with another program's invisible text layer. Each page's
 * words are known, so recognition can be checked.
 */

export const SCAN_LINES = [
  'Quarterly report for the north region',
  'Revenue grew by twelve percent this year',
  'Contact the finance team for details'
] as const

const DPI = 300

function textPage(mupdf: MupdfModule, lines: readonly string[]): Uint8Array {
  const b = new DocBuilder(mupdf)
  try {
    b.addTextPage(lines, { fontSize: 18 })
    return b.save()
  } finally {
    b.destroy()
  }
}

/** The page rendered at 300 dpi, grey, turned by `degrees` (the image grows to hold it). */
function scan(mupdf: MupdfModule, bytes: Uint8Array, degrees: number): Mupdf.Pixmap {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
  try {
    const page = doc.loadPage(0)
    const s = DPI / 72
    return page.toPixmap(
      mupdf.Matrix.concat(mupdf.Matrix.rotate(degrees), mupdf.Matrix.scale(s, s)),
      mupdf.ColorSpace.DeviceGray,
      false
    )
  } finally {
    doc.destroy()
  }
}

/** Compresses the grey range (faint ink on grey paper) and adds a little noise, deterministically. */
function faint(pm: Mupdf.Pixmap): void {
  const px = pm.getPixels()
  let x = 12345
  for (let i = 0; i < px.length; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    const noise = ((x >>> 16) % 17) - 8
    px[i] = Math.max(0, Math.min(255, Math.round(150 + (px[i] ?? 255) * 0.33) + noise))
  }
}

function imageDoc(
  mupdf: MupdfModule,
  pm: Mupdf.Pixmap,
  opts: { width?: number; height?: number; rotate?: Mupdf.Rotate; extra?: string } = {}
): Uint8Array {
  const b = new DocBuilder(mupdf)
  try {
    const w = opts.width ?? 612
    const h = opts.height ?? 792
    const img = b.doc.addImage(new mupdf.Image(pm))
    const res = b.doc.addObject({ XObject: { Im0: img }, Font: b.resources.get('Font') })
    b.addRawPage([0, 0, w, h], `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q\n${opts.extra ?? ''}`, opts.rotate ?? 0, res)
    return b.save()
  } finally {
    b.destroy()
  }
}

export function scanFixtures(
  mupdf: MupdfModule
): { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }[] {
  const source = textPage(mupdf, SCAN_LINES)
  const out: { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }[] = []
  const words = [...SCAN_LINES]

  // A clean 300 dpi scan, then the same tilted by 3 degrees.
  const straight = scan(mupdf, source, 0)
  out.push({
    name: 'scan300',
    file: 'scan-300dpi.pdf',
    bytes: imageDoc(mupdf, straight),
    entry: {
      description: 'One text page scanned at 300 dpi grey; no text layer (M11)',
      pageCount: 1,
      expect: { lines: words }
    }
  })
  const skewed = scan(mupdf, source, 3)
  // The tilted image is larger than the page: draw it at the size that keeps 300 dpi, centred.
  const sw = (skewed.getWidth() * 72) / DPI
  const sh = (skewed.getHeight() * 72) / DPI
  {
    const b = new DocBuilder(mupdf)
    try {
      const img = b.doc.addImage(new mupdf.Image(skewed))
      const res = b.doc.addObject({ XObject: { Im0: img } })
      const x = (612 - sw) / 2
      const y = (792 - sh) / 2
      b.addRawPage([0, 0, 612, 792], `q ${sw} 0 0 ${sh} ${x} ${y} cm /Im0 Do Q`, 0, res)
      out.push({
        name: 'scanSkewed',
        file: 'scan-skewed.pdf',
        bytes: b.save(),
        entry: {
          description: 'The 300 dpi scan tilted by 3 degrees (deskew, M11)',
          pageCount: 1,
          expect: { lines: words, degrees: 3 }
        }
      })
    } finally {
      b.destroy()
    }
  }
  out.push({
    name: 'scanUpsideDown',
    file: 'scan-upside-down.pdf',
    bytes: imageDoc(mupdf, scan(mupdf, source, 180)),
    entry: {
      description: 'The 300 dpi scan upside down (auto-rotate, M11)',
      pageCount: 1,
      expect: { lines: words }
    }
  })
  // Scanned sideways and shown upright by /Rotate 90.
  out.push({
    name: 'scanRotatePage',
    file: 'scan-rotate-90.pdf',
    bytes: imageDoc(mupdf, scan(mupdf, source, -90), { width: 792, height: 612, rotate: 90 }),
    entry: {
      description: 'A scan stored sideways (792 × 612) on a page with /Rotate 90, so it shows upright (M11)',
      pageCount: 1,
      expect: { lines: words }
    }
  })
  const low = scan(mupdf, source, 0)
  faint(low)
  out.push({
    name: 'scanFaint',
    file: 'scan-faint.pdf',
    bytes: imageDoc(mupdf, low),
    entry: {
      description:
        'The 300 dpi scan with faint ink on grey paper and noise (contrast boost, confidence report, M11)',
      pageCount: 1,
      expect: { lines: words }
    }
  })
  // Another program's OCR: invisible text with the wrong words.
  out.push({
    name: 'scanWithLayer',
    file: 'scan-with-layer.pdf',
    bytes: imageDoc(mupdf, scan(mupdf, source, 0), {
      extra: `BT 3 Tr /F1 18 Tf 72 720 Td ${pdfString('OLD LAYER TEXT from another program')} Tj ET`
    }),
    entry: {
      description:
        'The 300 dpi scan with another program’s invisible (3 Tr) text layer of wrong words (force redo, M11)',
      pageCount: 1,
      textByPage: { 0: ['OLD LAYER TEXT'] },
      expect: { lines: words, oldLayer: 'OLD LAYER TEXT from another program' }
    }
  })
  for (const pm of [straight, skewed, low]) pm.destroy()
  return out
}
