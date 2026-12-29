import type * as Mupdf from 'mupdf'
import { SIZE_CATEGORIES, type SizeBreakdown, type SizeCategory } from '@shared/convert/optimize'

/**
 * The size breakdown (M12): every object of the file sorted into images,
 * fonts, page content, metadata and other.
 *
 * Images include their ICC colour profiles. Stream data is counted at its
 * stored (encoded) size. Dictionaries can sit
 * inside compressed object streams, whose share of the file can't be read
 * per object, so the file's remaining bytes (dictionaries, object streams,
 * cross-reference data) are shared out in proportion to each dictionary's
 * text. The categories then add up to the file size exactly.
 */

const FONT_KEYS = [
  'FontDescriptor',
  'FontFile',
  'FontFile2',
  'FontFile3',
  'ToUnicode',
  'Widths',
  'W',
  'Encoding',
  'CIDToGIDMap',
  'CIDSet'
]

const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)

/** `resolve()` throws on a missing (null) object (D-003). */
const resolved = (o: Mupdf.PDFObject): Mupdf.PDFObject => (o.isNull() ? o : o.resolve())

/** Object numbers that belong to fonts: font dictionaries and what they point to. */
function fontObjects(doc: Mupdf.PDFDocument, count: number): Set<number> {
  const out = new Set<number>()
  const add = (o: Mupdf.PDFObject, depth: number): void => {
    if (depth > 4 || !o.isIndirect()) return
    const num = o.asIndirect()
    if (out.has(num)) return
    out.add(num)
    const r = resolved(o)
    if (r.isArray()) {
      for (let i = 0; i < r.length; i++) add(r.get(i), depth + 1)
      return
    }
    if (!r.isDictionary()) return
    for (const k of FONT_KEYS) add(r.get(k), depth + 1)
    const desc = r.get('DescendantFonts')
    if (desc.isIndirect()) add(desc, depth + 1)
    const arr = resolved(desc)
    if (arr.isArray()) for (let i = 0; i < arr.length; i++) add(arr.get(i), depth + 1)
  }
  for (let n = 1; n < count; n++) {
    const o = doc.newIndirect(n)
    const r = resolved(o)
    if (r.isDictionary() && nameOf(r.get('Type')) === 'Font') add(o, 0)
  }
  return out
}

/** Page content streams (/Contents, single or arrays). */
function contentObjects(doc: Mupdf.PDFDocument): Set<number> {
  const out = new Set<number>()
  for (let i = 0; i < doc.countPages(); i++) {
    const c = doc.findPage(i).get('Contents')
    if (c.isIndirect()) out.add(c.asIndirect())
    const arr = resolved(c)
    if (arr.isArray())
      for (let k = 0; k < arr.length; k++) if (arr.get(k).isIndirect()) out.add(arr.get(k).asIndirect())
  }
  return out
}

function classify(
  o: Mupdf.PDFObject,
  num: number,
  fonts: ReadonlySet<number>,
  contents: ReadonlySet<number>,
  info: number
): SizeCategory | 'skip' {
  const r = resolved(o)
  if (!r.isDictionary()) return fonts.has(num) ? 'fonts' : 'other'
  const type = nameOf(r.get('Type'))
  const sub = nameOf(r.get('Subtype'))
  if (type === 'ObjStm' || type === 'XRef') return 'skip'
  if (fonts.has(num)) return 'fonts'
  if (o.isStream()) {
    // ICC colour profiles (/N, no type) come with the images that use them.
    if (sub === 'Image' || (type === null && sub === null && r.get('N').isNumber())) return 'images'
    if (type === 'Metadata' || sub === 'XML') return 'metadata'
    if (contents.has(num) || sub === 'Form' || r.get('PatternType').isNumber()) return 'content'
    return 'other'
  }
  if (num === info || r.get('PieceInfo').isDictionary()) return num === info ? 'metadata' : 'other'
  return 'other'
}

export function analyzeSize(doc: Mupdf.PDFDocument, fileSize: number): SizeBreakdown {
  const count = doc.countObjects()
  const fonts = fontObjects(doc, count)
  const contents = contentObjects(doc)
  const infoRef = doc.getTrailer().get('Info')
  const info = infoRef.isIndirect() ? infoRef.asIndirect() : -1
  const data: Record<SizeCategory, number> = { images: 0, fonts: 0, content: 0, metadata: 0, other: 0 }
  const text: Record<SizeCategory, number> = { images: 0, fonts: 0, content: 0, metadata: 0, other: 0 }
  let images = 0
  const fontDicts = new Set<number>()
  for (let n = 1; n < count; n++) {
    const o = doc.newIndirect(n)
    const r = resolved(o)
    if (r.isNull()) continue
    const cat = classify(o, n, fonts, contents, info)
    if (cat === 'skip') continue
    if (o.isStream() && nameOf(r.get('Subtype')) === 'Image') images++
    if (r.isDictionary() && nameOf(r.get('Type')) === 'Font') fontDicts.add(n)
    text[cat] += String(r).length + 12
    if (o.isStream()) {
      try {
        data[cat] += o.readRawStream().getLength()
      } catch {
        // An unreadable stream counts as nothing; the rest of the file is still shared out.
      }
    }
  }
  const streamBytes = SIZE_CATEGORIES.reduce((s, c) => s + data[c], 0)
  const textBytes = SIZE_CATEGORIES.reduce((s, c) => s + text[c], 0)
  const rest = Math.max(0, fileSize - streamBytes)
  const bytes = {} as Record<SizeCategory, number>
  let given = 0
  for (const c of SIZE_CATEGORIES) {
    bytes[c] = data[c] + (textBytes > 0 ? Math.floor((rest * text[c]) / textBytes) : 0)
    given += bytes[c]
  }
  // Rounding (and any streams larger than the file claims) lands in "other".
  bytes.other += fileSize - given
  return { total: fileSize, bytes, images, fonts: fontDicts.size }
}
