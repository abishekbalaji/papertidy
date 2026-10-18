import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'

/** Escapes a string for a PDF literal string in a content stream. */
export function pdfString(s: string): string {
  return '(' + s.replace(/[\\()]/g, (c) => '\\' + c) + ')'
}

/** Deterministic filler text (no randomness: fixtures must be reproducible). */
export function filler(seed: number, words: number): string {
  const vocab = [
    'folio',
    'page',
    'render',
    'margin',
    'quartz',
    'lumen',
    'vector',
    'glyph',
    'ledger',
    'harbor',
    'saffron',
    'meadow',
    'cipher',
    'nimbus',
    'orchid',
    'pivot',
    'rivet',
    'sable',
    'tundra',
    'umber'
  ]
  const out: string[] = []
  let x = seed * 2654435761
  for (let i = 0; i < words; i++) {
    x = (x * 1103515245 + 12345) >>> 0
    out.push(vocab[x % vocab.length] ?? 'folio')
  }
  return out.join(' ')
}

/**
 * A small helper around a PDFDocument with one shared Helvetica resource dict,
 * so pages can be written as plain content-stream text.
 */
export class DocBuilder {
  readonly doc: Mupdf.PDFDocument
  readonly resources: Mupdf.PDFObject

  constructor(readonly mupdf: MupdfModule) {
    this.doc = new mupdf.PDFDocument()
    const helv = this.doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const bold = this.doc.addSimpleFont(new mupdf.Font('Helvetica-Bold'))
    this.resources = this.doc.addObject({ Font: { F1: helv, F2: bold } })
  }

  /** Adds a page of text lines (PDF user space: y up from the bottom). Returns the page index. */
  addTextPage(
    lines: readonly string[],
    opts: { width?: number; height?: number; rotate?: Mupdf.Rotate; fontSize?: number; extra?: string } = {}
  ): number {
    const w = opts.width ?? 612
    const h = opts.height ?? 792
    const size = opts.fontSize ?? 12
    const leading = size * 1.4
    let content = `BT /F1 ${size} Tf ${leading} TL 72 ${h - 72} Td\n`
    for (const line of lines) content += `${pdfString(line)} Tj T*\n`
    content += 'ET\n' + (opts.extra ?? '')
    return this.addRawPage([0, 0, w, h], content, opts.rotate ?? 0)
  }

  addRawPage(
    mediabox: Mupdf.Rect,
    content: string,
    rotate: Mupdf.Rotate = 0,
    resources?: Mupdf.PDFObject
  ): number {
    this.doc.insertPage(-1, this.doc.addPage(mediabox, rotate, resources ?? this.resources, content))
    return this.doc.countPages() - 1
  }

  save(options = 'compress,garbage'): Uint8Array {
    return this.doc.saveToBuffer(options).asUint8Array().slice()
  }

  destroy(): void {
    this.doc.destroy()
  }
}

/** Renders `bytes` page by page to grayscale pixmaps at `dpi`. Caller destroys them. */
export function renderPagesGray(mupdf: MupdfModule, bytes: Uint8Array, dpi: number): Mupdf.Pixmap[] {
  const src = mupdf.Document.openDocument(bytes, 'application/pdf')
  try {
    const out: Mupdf.Pixmap[] = []
    const scale = dpi / 72
    for (let i = 0; i < src.countPages(); i++) {
      const page = src.loadPage(i)
      try {
        out.push(page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceGray, false))
      } finally {
        page.destroy()
      }
    }
    return out
  } finally {
    src.destroy()
  }
}

/** Adds an image XObject named /Im0 to a fresh resource dict and returns a page drawing it full-bleed. */
export function addImagePage(b: DocBuilder, image: Mupdf.Image, width: number, height: number): number {
  const imgRef = b.doc.addImage(image)
  const res = b.doc.addObject({ XObject: { Im0: imgRef } })
  return b.addRawPage([0, 0, width, height], `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`, 0, res)
}

/** Marks a value that must be written as a PDF Name (e.g. /Off). */
export class PdfName {
  constructor(readonly name: string) {}
}

/**
 * Converts a plain JS value for PDFObject.put. MuPDF.js writes a bare JS
 * string as a *Name* (`/foo`), not a string (`(foo)`), so strings go through
 * newString() and names must be marked with PdfName.
 */
export function toPdfValue(b: DocBuilder, v: unknown): unknown {
  const { doc } = b
  if (v instanceof PdfName) return doc.newName(v.name)
  if (typeof v === 'string') return doc.newString(v)
  if (v instanceof b.mupdf.PDFObject) return v
  if (Array.isArray(v)) {
    const arr = doc.newArray()
    for (const item of v) arr.push(toPdfValue(b, item))
    return arr
  }
  if (v !== null && typeof v === 'object') {
    const dict = doc.newDictionary()
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) dict.put(k, toPdfValue(b, val))
    return dict
  }
  return v
}

/**
 * Creates a form field widget. MuPDF's createAnnotation('Widget') gives us the
 * annotation; the field dictionary keys are set through PDFObject and the
 * widget is registered in /AcroForm /Fields.
 */
export function addWidget(
  b: DocBuilder,
  page: Mupdf.PDFPage,
  rect: Mupdf.Rect,
  field: Record<string, unknown>,
  parent?: Mupdf.PDFObject
): Mupdf.PDFAnnotation {
  const annot = page.createAnnotation('Widget')
  annot.setRect(rect)
  const obj = annot.getObject()
  for (const [k, v] of Object.entries(field)) obj.put(k, toPdfValue(b, v))
  if (parent) {
    obj.put('Parent', parent)
    parent.get('Kids').push(obj)
  } else {
    acroFormFields(b).push(obj)
  }
  return annot
}

export function acroFormFields(b: DocBuilder): Mupdf.PDFObject {
  const root = b.doc.getTrailer().get('Root')
  let acro = root.get('AcroForm')
  if (acro.isNull()) {
    acro = b.doc.addObject({
      Fields: [],
      DA: b.doc.newString('/Helv 0 Tf 0 g'),
      DR: { Font: { Helv: b.resources.get('Font').get('F1') } }
    })
    root.put('AcroForm', acro)
  }
  return acro.get('Fields')
}

/** Fills a gradient RGB pixmap without touching every byte from JS in a hot loop where avoidable. */
export function gradientPixmap(mupdf: MupdfModule, w: number, h: number): Mupdf.Pixmap {
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
  const px = pm.getPixels()
  const stride = pm.getStride()
  for (let y = 0; y < h; y++) {
    const row = y * stride
    const g = (y * 255) / h
    for (let x = 0; x < w; x++) {
      const i = row + x * 3
      px[i] = (x * 255) / w
      px[i + 1] = g
      px[i + 2] = ((x ^ y) & 0xff) >> 1
    }
  }
  return pm
}
