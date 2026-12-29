import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { displayPoint, type Orientation } from '../../src/shared/convert/exif'
import { pdfString } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Converting and exporting (M14):
 * - `images/`: sample images, each upright a white picture with a red block
 *   in its top-left corner: PNG, JPEG, BMP, and JPEG with every EXIF
 *   orientation (stored turned, so only applying the tag shows it upright).
 *   TIFF, GIF, JPEG 2000 and WebP samples are committed in
 *   tests/fixtures/images (MuPDF can't write them).
 * - `export-structure.pdf`: a title, two heading levels, bold and italic,
 *   lists, a hyphenated line, an image, and two columns on page 2.
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

const W = 160
const H = 80

/** The upright picture: white, a red block top-left (40 × 20), a blue block bottom-right. */
function upright(mupdf: MupdfModule): Mupdf.Pixmap {
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, W, H], false)
  pm.clear(255)
  const px = pm.getPixels()
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3
      if (x < 40 && y < 20) [px[i], px[i + 1], px[i + 2]] = [255, 0, 0]
      else if (x >= W - 40 && y >= H - 20) [px[i], px[i + 1], px[i + 2]] = [0, 0, 255]
    }
  return pm
}

/** The picture as a camera stores it for orientation `o` (so that applying `o` shows `up`). */
function stored(mupdf: MupdfModule, up: Mupdf.Pixmap, o: Orientation): Mupdf.Pixmap {
  const [sw, sh] = o >= 5 ? [H, W] : [W, H]
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, sw, sh], false)
  const src = up.getPixels()
  const dst = pm.getPixels()
  for (let v = 0; v < sh; v++)
    for (let u = 0; u < sw; u++) {
      const [X, Y] = displayPoint(o, (u + 0.5) / sw, (v + 0.5) / sh)
      const x = Math.min(W - 1, Math.floor(X * W))
      const y = Math.min(H - 1, Math.floor(Y * H))
      for (let c = 0; c < 3; c++) dst[(v * sw + u) * 3 + c] = src[(y * W + x) * 3 + c] ?? 0
    }
  return pm
}

/** A JPEG with an EXIF APP1 segment holding only the orientation tag. */
function withExif(jpeg: Uint8Array, o: Orientation): Uint8Array {
  const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, o, 0, 0, 0, 0, 0, 0, 0]
  // "Exif" and two zero bytes, then the TIFF data.
  const payload = [0x45, 0x78, 0x69, 0x66, 0, 0].concat(tiff)
  const len = payload.length + 2
  const app1 = [0xff, 0xe1, len >> 8, len & 0xff, ...payload]
  const out = new Uint8Array(jpeg.length + app1.length)
  out.set(jpeg.subarray(0, 2))
  out.set(app1, 2)
  out.set(jpeg.subarray(2), 2 + app1.length)
  return out
}

/** A 24-bit BMP (bottom-up rows, padded to 4 bytes). */
function bmp(pm: Mupdf.Pixmap): Uint8Array {
  const w = pm.getWidth()
  const h = pm.getHeight()
  const row = Math.ceil((w * 3) / 4) * 4
  const out = new Uint8Array(54 + row * h)
  const v = new DataView(out.buffer)
  out[0] = 0x42
  out[1] = 0x4d
  v.setUint32(2, out.length, true)
  v.setUint32(10, 54, true)
  v.setUint32(14, 40, true)
  v.setInt32(18, w, true)
  v.setInt32(22, h, true)
  v.setUint16(26, 1, true)
  v.setUint16(28, 24, true)
  v.setUint32(34, row * h, true)
  const px = pm.getPixels()
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 3
      const d = 54 + (h - 1 - y) * row + x * 3
      out[d] = px[s + 2] ?? 0
      out[d + 1] = px[s + 1] ?? 0
      out[d + 2] = px[s] ?? 0
    }
  return out
}

/** Writes the sample images into `dir`; returns their names. */
export function writeSampleImages(mupdf: MupdfModule, dir: string): string[] {
  mkdirSync(dir, { recursive: true })
  const up = upright(mupdf)
  const files: [string, Uint8Array][] = [
    ['sample.png', up.asPNG()],
    ['sample.jpg', up.asJPEG(90)],
    ['sample.bmp', bmp(up)]
  ]
  for (const o of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
    const s = stored(mupdf, up, o)
    files.push([`exif-${o}.jpg`, withExif(s.asJPEG(95), o)])
    s.destroy()
  }
  up.destroy()
  for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes)
  return files.map(([n]) => n)
}

export const EXPORT_STRUCTURE = {
  title: 'Folio Export Test',
  headings: [
    [1, 'Introduction'],
    [2, 'Details'],
    [1, 'Two columns']
  ],
  hyphenated: 'This example shows a hyphenated word.',
  bullets: ['First item', 'Second item'],
  numbered: ['Numbered one', 'Numbered two'],
  columns: ['Left column text', 'Right column text']
} as const

function exportStructure(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const font = (n: string): Mupdf.PDFObject => doc.addSimpleFont(new mupdf.Font(n))
    const fonts = { F1: font('Helvetica'), F2: font('Helvetica-Bold'), F3: font('Helvetica-Oblique') }
    const t = (f: string, size: number, x: number, y: number, s: string): string =>
      `BT /${f} ${size} Tf ${x} ${y} Td ${pdfString(s)} Tj ET`
    const photo = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 120, 80], false)
    photo.clear(200)
    const img = doc.addImage(new mupdf.Image(photo))
    photo.destroy()
    const page1 = [
      t('F2', 24, 72, 740, EXPORT_STRUCTURE.title),
      t('F2', 18, 72, 700, 'Introduction'),
      t('F1', 11, 72, 676, 'Folio turns the pages of a document into running text. This exam-'),
      t('F1', 11, 72, 662, 'ple shows a hyphenated word across two lines of one paragraph.'),
      `BT /F1 11 Tf 72 638 Td ${pdfString('This line has ')} Tj /F2 11 Tf ${pdfString('bold')} Tj /F1 11 Tf ${pdfString(' and ')} Tj /F3 11 Tf ${pdfString('italic')} Tj /F1 11 Tf ${pdfString(' words.')} Tj ET`,
      t('F2', 14, 72, 604, 'Details'),
      // The bullet is WinAnsi code 0x95 (octal 225) in these simple fonts.
      'BT /F1 11 Tf 72 580 Td (\\225 First item) Tj ET',
      'BT /F1 11 Tf 72 566 Td (\\225 Second item) Tj ET',
      t('F1', 11, 72, 542, '1. Numbered one'),
      t('F1', 11, 72, 528, '2. Numbered two'),
      'q 120 0 0 80 72 420 cm /Im0 Do Q',
      t('F3', 9, 72, 406, 'A grey picture.')
    ].join('\n')
    const res1 = doc.addObject({ Font: fonts, XObject: { Im0: img } })
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res1, page1))
    const col = (x: number, label: string): string[] =>
      [0, 1, 2, 3].map((i) => t('F1', 11, x, 680 - i * 14, `${label} line ${i + 1} of the column.`))
    const page2 = [
      t('F2', 18, 72, 720, 'Two columns'),
      ...col(72, 'Left column text'),
      ...col(330, 'Right column text')
    ].join('\n')
    const res2 = doc.addObject({ Font: fonts })
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res2, page2))
    return {
      name: 'exportStructure',
      file: 'export-structure.pdf',
      bytes: doc.saveToBuffer('compress').asUint8Array().slice(),
      entry: {
        description:
          'Title 24 pt bold, headings 18 and 14 pt bold, 11 pt body with a hyphenated line, bold and italic words, bullets and a numbered list, an image with a caption; page 2: two columns (M14 export)',
        pageCount: 2,
        expect: { structure: EXPORT_STRUCTURE }
      }
    }
  } finally {
    doc.destroy()
  }
}

export function convertFixtures(mupdf: MupdfModule, generatedDir: string): Fixture[] {
  writeSampleImages(mupdf, join(generatedDir, 'images'))
  return [exportStructure(mupdf)]
}
