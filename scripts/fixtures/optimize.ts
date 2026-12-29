import { deflateSync } from 'node:zlib'
import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { DocBuilder, pdfString } from './builders'
import type { FixtureEntry } from './manifest'
import { SCAN_LINES } from './scans'

/**
 * Optimize and compress (M12):
 * - `scan-photo.pdf`: what a scanner saving losslessly produces: 300 dpi
 *   colour pages with paper texture, sensor noise and a photo, Flate.
 * - `bloated.pdf`: every kind of image and waste Optimize has to handle
 *   or leave alone, each named in the manifest.
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

const PHOTO_DPI = 300

/** A deterministic pseudo-random generator (the same file every run). */
function lcg(seed: number): () => number {
  let x = seed >>> 0
  return () => {
    x = (x * 1103515245 + 12345) >>> 0
    return x >>> 16
  }
}

/** Paper (a warm off-white with slow blotches), ink slightly blue-grey, and sensor noise on every channel. */
function scanTexture(pm: Mupdf.Pixmap, seed: number): void {
  const px = pm.getPixels()
  const w = pm.getWidth()
  const n = pm.getNumberOfComponents()
  const rand = lcg(seed)
  for (let i = 0, p = 0; i < px.length; i += n, p++) {
    const x = p % w
    const y = Math.floor(p / w)
    const ink = 1 - (px[i] ?? 255) / 255
    const blotch = 6 * Math.sin(x / 97) * Math.cos(y / 131)
    const paper = [238 + blotch, 233 + blotch, 218 + blotch]
    const inkRgb = [40, 44, 62]
    for (let c = 0; c < 3; c++) {
      const v = (paper[c] ?? 0) * (1 - ink) + (inkRgb[c] ?? 0) * ink + ((rand() % 13) - 6)
      px[i + c] = Math.max(0, Math.min(255, Math.round(v)))
    }
  }
}

/** A photo-like patch (smooth colour fields, edges and grain) drawn into the pixmap at (x0, y0). */
function photoPatch(pm: Mupdf.Pixmap, x0: number, y0: number, w: number, h: number, seed: number): void {
  const px = pm.getPixels()
  const stride = pm.getStride()
  const n = pm.getNumberOfComponents()
  const rand = lcg(seed)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y0 + y) * stride + (x0 + x) * n
      const sky = y < h * 0.55
      const r = sky ? 90 + (60 * y) / h : 70 + 40 * Math.sin(x / 23)
      const g = sky ? 140 + (50 * y) / h : 110 + 30 * Math.cos(y / 17)
      const b = sky ? 210 - (40 * y) / h : 50 + 20 * Math.sin((x + y) / 11)
      const grain = (rand() % 21) - 10
      px[i] = Math.max(0, Math.min(255, Math.round(r + grain)))
      px[i + 1] = Math.max(0, Math.min(255, Math.round(g + grain)))
      px[i + 2] = Math.max(0, Math.min(255, Math.round(b + grain)))
    }
}

const PHOTO_PAGES: readonly (readonly string[])[] = [
  [...SCAN_LINES, '', 'The photo below shows the new warehouse site.'],
  [
    'Second page of the scanned report',
    'Costs fell by four percent in the third quarter',
    'Staff numbers stayed the same'
  ],
  [
    'Third page of the scanned report',
    'The board meets again in the spring',
    'Questions go to the finance office'
  ]
]

function scanPhoto(mupdf: MupdfModule): Fixture {
  const source = new DocBuilder(mupdf)
  let text: Uint8Array
  try {
    for (const lines of PHOTO_PAGES) source.addTextPage(lines, { fontSize: 16 })
    text = source.save()
  } finally {
    source.destroy()
  }
  const src = mupdf.Document.openDocument(text, 'application/pdf')
  const b = new DocBuilder(mupdf)
  try {
    const s = PHOTO_DPI / 72
    PHOTO_PAGES.forEach((_, i) => {
      const pm = src.loadPage(i).toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceRGB, false)
      try {
        scanTexture(pm, 1000 + i)
        if (i === 0) photoPatch(pm, 300, 900, 1800, 1200, 77)
        const img = b.doc.addImage(new mupdf.Image(pm))
        const res = b.doc.addObject({ XObject: { Im0: img } })
        b.addRawPage([0, 0, 612, 792], 'q 612 0 0 792 0 0 cm /Im0 Do Q', 0, res)
      } finally {
        pm.destroy()
      }
    })
    return {
      name: 'scanPhoto',
      file: 'scan-photo.pdf',
      bytes: b.save(),
      entry: {
        description:
          'Three 300 dpi colour scans as a scanner saves them losslessly: paper texture, noise, a photo on page 1; Flate (M12 Balanced acceptance)',
        pageCount: 3,
        expect: { dpi: PHOTO_DPI, lines: PHOTO_PAGES.map((l) => l[0]) }
      }
    }
  } finally {
    b.destroy()
    src.destroy()
  }
}

/** An RGB gradient with grain (photo-like), `w`×`h`. */
function photoPixmap(mupdf: MupdfModule, w: number, h: number, seed: number): Mupdf.Pixmap {
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
  pm.clear(255)
  photoPatch(pm, 0, 0, w, h, seed)
  return pm
}

function bloated(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const n = (v: string): Mupdf.PDFObject => doc.newName(v)
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const unusedFont = doc.addSimpleFont(new mupdf.Font('Courier'))

    // A photo (600×400) drawn 2 in wide on page 1 (300 dpi) and 4 in wide on page 2 (150 dpi).
    const photoPm = photoPixmap(mupdf, 600, 400, 5)
    const photo = doc.addImage(new mupdf.Image(photoPm))
    // The same image again as another object (deduplication). Written as a raw
    // stream: addImage reuses the object for an image it has already added.
    const photoCopy = doc.addRawStream(photo.readRawStream(), photo.resolve())
    photoPm.destroy()

    // CMYK, 400×300.
    const cmykPm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceCMYK, [0, 0, 400, 300], false)
    {
      const px = cmykPm.getPixels()
      for (let i = 0, p = 0; i < px.length; i += 4, p++) {
        const x = p % 400
        const y = Math.floor(p / 400)
        px[i] = Math.round((255 * x) / 400)
        px[i + 1] = Math.round((255 * y) / 300)
        px[i + 2] = 60
        px[i + 3] = x < 40 ? 200 : 0
      }
    }
    const cmyk = doc.addImage(new mupdf.Image(cmykPm))
    cmykPm.destroy()

    // Indexed (4 colours) 200×200, 8 bits per index.
    const idx = new Uint8Array(200 * 200)
    for (let i = 0; i < idx.length; i++) idx[i] = (Math.floor((i % 200) / 50) + Math.floor(i / 200 / 50)) % 4
    const indexed = doc.addRawStream(deflateSync(idx), {
      Type: n('XObject'),
      Subtype: n('Image'),
      Width: 200,
      Height: 200,
      BitsPerComponent: 8,
      ColorSpace: [
        n('Indexed'),
        n('DeviceRGB'),
        3,
        doc.newByteString([255, 0, 0, 0, 128, 0, 0, 0, 255, 255, 255, 0])
      ],
      Filter: n('FlateDecode')
    })

    // A photo with a soft mask (a soft-edged circle), 300×300.
    const softPm = photoPixmap(mupdf, 300, 300, 9)
    const alpha = new Uint8Array(300 * 300)
    for (let y = 0; y < 300; y++)
      for (let x = 0; x < 300; x++) {
        const d = Math.hypot(x - 150, y - 150)
        alpha[y * 300 + x] = Math.max(0, Math.min(255, Math.round((140 - d) * 8)))
      }
    const smask = doc.addRawStream(deflateSync(alpha), {
      Type: n('XObject'),
      Subtype: n('Image'),
      Width: 300,
      Height: 300,
      BitsPerComponent: 8,
      ColorSpace: n('DeviceGray'),
      Filter: n('FlateDecode')
    })
    const softRgb = new Uint8Array(softPm.getPixels())
    softPm.destroy()
    const soft = doc.addRawStream(deflateSync(softRgb), {
      Type: n('XObject'),
      Subtype: n('Image'),
      Width: 300,
      Height: 300,
      BitsPerComponent: 8,
      ColorSpace: n('DeviceRGB'),
      SMask: smask,
      Filter: n('FlateDecode')
    })

    // A grey image with /Decode [1 0] (stored inverted), 200×100.
    const inv = new Uint8Array(200 * 100)
    for (let i = 0; i < inv.length; i++) inv[i] = (i % 200) + 30
    const decoded = doc.addRawStream(deflateSync(inv), {
      Type: n('XObject'),
      Subtype: n('Image'),
      Width: 200,
      Height: 100,
      BitsPerComponent: 8,
      ColorSpace: n('DeviceGray'),
      Decode: [1, 0],
      Filter: n('FlateDecode')
    })

    // A 1-bit image (a bilevel scan): never turned into JPEG.
    const bits = new Uint8Array((800 / 8) * 400)
    for (let y = 0; y < 400; y++)
      for (let xb = 0; xb < 100; xb++) bits[y * 100 + xb] = (y >> 3) % 2 ? 0xf0 : 0x0f
    const bilevel = doc.addRawStream(deflateSync(bits), {
      Type: n('XObject'),
      Subtype: n('Image'),
      Width: 800,
      Height: 400,
      BitsPerComponent: 1,
      ColorSpace: n('DeviceGray'),
      Filter: n('FlateDecode')
    })

    // A stencil mask (image mask): painted in the fill colour.
    const stencil = doc.addRawStream(deflateSync(bits), {
      Type: n('XObject'),
      Subtype: n('Image'),
      Width: 800,
      Height: 400,
      BitsPerComponent: 1,
      ImageMask: true,
      Filter: n('FlateDecode')
    })

    // An image never drawn (an unused resource), large enough to matter.
    const unusedPm = photoPixmap(mupdf, 500, 500, 13)
    const unusedImage = doc.addImage(new mupdf.Image(unusedPm))
    unusedPm.destroy()

    // A photo only inside a form XObject, the form drawn 3 in wide on page 2.
    const formPm = photoPixmap(mupdf, 900, 600, 21)
    const formImage = doc.addImage(new mupdf.Image(formPm))
    formPm.destroy()
    const form = doc.addStream('q 100 0 0 66.67 0 0 cm /ImF Do Q', {
      Type: n('XObject'),
      Subtype: n('Form'),
      BBox: [0, 0, 100, 66.67],
      Resources: { XObject: { ImF: formImage } }
    })

    // A photo only in a stamp's appearance (PaperTidy can't see its drawn size): left alone.
    const stampPm = photoPixmap(mupdf, 800, 400, 33)
    const stampImage = doc.addImage(new mupdf.Image(stampPm))
    stampPm.destroy()

    const extGState = doc.addObject({ Type: n('ExtGState'), CA: 0.5 })
    const unusedGState = doc.addObject({ Type: n('ExtGState'), ca: 0.3 })

    const page1 = [
      `BT /F1 14 Tf 72 740 Td ${pdfString('Optimize test document')} Tj ET`,
      'q 144 0 0 96 72 600 cm /Photo Do Q',
      'q 144 0 0 108 250 600 cm /Cmyk Do Q',
      'q 100 0 0 100 420 600 cm /Indexed Do Q',
      'q 144 0 0 144 72 420 cm /Soft Do Q',
      'q 144 0 0 72 250 460 cm /Decoded Do Q',
      'q 200 0 0 100 72 280 cm /Bilevel Do Q',
      'q /GS1 gs 0.8 0 0 rg 300 0 0 150 300 260 cm /Stencil Do Q'
    ].join('\n')
    const res1 = doc.addObject({
      Font: { F1: font, F9: unusedFont },
      ExtGState: { GS1: extGState, GSUnused: unusedGState },
      XObject: {
        Photo: photo,
        Cmyk: cmyk,
        Indexed: indexed,
        Soft: soft,
        Decoded: decoded,
        Bilevel: bilevel,
        Stencil: stencil,
        Unused: unusedImage
      }
    })
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res1, page1))

    const page2 = [
      `BT /F1 14 Tf 72 740 Td ${pdfString('Page two: the photo larger, its copy, and a form')} Tj ET`,
      'q 288 0 0 192 72 500 cm /Photo Do Q',
      'q 144 0 0 96 380 500 cm /PhotoCopy Do Q',
      'q 2.16 0 0 2.16 72 200 cm /Fm Do Q'
    ].join('\n')
    const res2 = doc.addObject({
      Font: { F1: font },
      XObject: { Photo: photo, PhotoCopy: photoCopy, Fm: form }
    })
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res2, page2))

    // The stamp on page 2, 2 in × 1 in, with the photo in its appearance.
    const ap = doc.addStream('q 144 0 0 72 0 0 cm /ImS Do Q', {
      Type: n('XObject'),
      Subtype: n('Form'),
      BBox: [0, 0, 144, 72],
      Resources: { XObject: { ImS: stampImage } }
    })
    const stamp = doc.addObject({
      Type: n('Annot'),
      Subtype: n('Stamp'),
      Rect: [400, 80, 544, 152],
      AP: { N: ap },
      F: 4
    })
    doc.findPage(1).put('Annots', [stamp])

    // Metadata: an XMP stream and document properties.
    const xmp = doc.addStream(
      '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Optimize test</dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
      { Type: n('Metadata'), Subtype: n('XML') }
    )
    doc.getTrailer().get('Root').put('Metadata', xmp)
    doc
      .getTrailer()
      .put(
        'Info',
        doc.addObject({ Title: doc.newString('Optimize test'), Producer: doc.newString('Folio fixtures') })
      )

    // Content streams saved uncompressed (images keep their own compression).
    return {
      name: 'bloated',
      file: 'bloated.pdf',
      bytes: doc.saveToBuffer('garbage').asUint8Array().slice(),
      entry: {
        description:
          'Every image kind and waste Optimize meets: a photo drawn at two sizes and its duplicate, CMYK, Indexed, soft-masked, Decode-inverted, 1-bit, a stencil, an unused image, font and graphics state, an image inside a form and one only in a stamp, XMP; content uncompressed (M12)',
        pageCount: 2,
        expect: {
          // Resource name → what Optimize does with the image on Balanced.
          images: {
            Photo: 'recompressed as JPEG (drawn at 300 and 150 dpi: 150 dpi effective, not downsampled)',
            PhotoCopy: 'merged with Photo first, so it is drawn at Photo’s sizes too',
            Cmyk: 'kept: CMYK at 200 dpi is not downsampled, and CMYK is never JPEG’d',
            Indexed: 'kept lossless (few colours)',
            Soft: 'recompressed as JPEG, soft mask kept',
            Decoded: 'kept: JPEG would be larger than its Flate data',
            Bilevel: 'skip: 1-bit',
            Stencil: 'skip: image mask',
            Unused: 'removed (never drawn)',
            ImF: 'downsample (900 px over 3 in: 300 dpi > 225)',
            ImS: 'skip: only in an annotation appearance'
          },
          unused: { Font: ['F9'], ExtGState: ['GSUnused'], XObject: ['Unused'] }
        }
      }
    }
  } finally {
    doc.destroy()
  }
}

export function optimizeFixtures(mupdf: MupdfModule): Fixture[] {
  return [scanPhoto(mupdf), bloated(mupdf)]
}
