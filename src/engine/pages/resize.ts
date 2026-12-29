import type * as Mupdf from 'mupdf'

/**
 * Page geometry through Form XObjects (M5, S19): a page's content becomes
 * one XObject, drawn scaled (resize) or several to a sheet (N-up).
 */

/** [a b c d e f], PDF user space. */
export type Matrix = readonly [number, number, number, number, number, number]

/** The visible box (crop box, else media box) in user space. */
export function visibleBox(page: Mupdf.PDFObject): [number, number, number, number] {
  const crop = page.getInheritable('CropBox')
  const box = crop.isArray() ? crop : page.getInheritable('MediaBox')
  const v = [0, 1, 2, 3].map((i) => (box.isArray() ? box.get(i).asNumber() : 0))
  const [x0 = 0, y0 = 0, x1 = 612, y1 = 792] = v
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]
}

/** The page's /Rotate as 0, 90, 180 or 270. */
export function rotationOf(page: Mupdf.PDFObject): 0 | 90 | 180 | 270 {
  const r = page.getInheritable('Rotate')
  const n = ((((r.isNumber() ? Math.round(r.asNumber() / 90) * 90 : 0) % 360) + 360) % 360) as
    0 | 90 | 180 | 270
  return n
}

/**
 * The page's content (all its content streams, its resources) as one Form
 * XObject clipped to its visible box. A transparency /Group comes along.
 */
export function wrapPage(
  doc: Mupdf.PDFDocument,
  page: Mupdf.PDFObject
): { xobj: Mupdf.PDFObject; box: [number, number, number, number] } {
  const parts: Uint8Array[] = []
  const contents = page.get('Contents')
  const add = (s: Mupdf.PDFObject): void => {
    if (s.isStream()) parts.push(s.readStream().asUint8Array().slice(), new Uint8Array([10]))
  }
  if (contents.isArray())
    contents.forEach((s) => {
      add(s)
    })
  else if (!contents.isNull()) add(contents)
  const size = parts.reduce((n, p) => n + p.length, 0)
  const buf = new Uint8Array(size)
  let o = 0
  for (const p of parts) {
    buf.set(p, o)
    o += p.length
  }
  const box = visibleBox(page)
  const dict: Record<string, unknown> = { Type: 'XObject', Subtype: 'Form', BBox: box }
  const res = page.getInheritable('Resources')
  if (!res.isNull()) dict['Resources'] = res
  const xobj = doc.addStream(buf, dict)
  const group = page.get('Group')
  if (!group.isNull()) xobj.put('Group', group)
  return { xobj, box }
}

/** Maps the box [x0 y0 x1 y1] into a w × h area, scaled to fit and centred. */
export function fitMatrix(box: readonly number[], w: number, h: number): Matrix {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box
  const bw = x1 - x0
  const bh = y1 - y0
  const s = Math.min(w / bw, h / bh)
  return [s, 0, 0, s, (w - bw * s) / 2 - x0 * s, (h - bh * s) / 2 - y0 * s]
}

const num = (v: number): string => String(Math.round(v * 10000) / 10000)
export const cm = (m: Matrix): string => `${m.map(num).join(' ')} cm`

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/** Point arrays of an annotation: [x y x y …] or arrays of them. */
const POINT_KEYS = ['QuadPoints', 'Vertices', 'L', 'CL'] as const

/**
 * Moves an annotation with its page's content (scale and translate only).
 * Its own appearance is kept: it is drawn into /Rect, which moves too (S12).
 */
export function transformAnnotation(doc: Mupdf.PDFDocument, annot: Mupdf.PDFObject, m: Matrix): void {
  const rect = annot.get('Rect')
  if (rect.isArray() && rect.length === 4) {
    const v = [0, 1, 2, 3].map((i) => rect.get(i).asNumber())
    const [ax, ay] = apply(m, v[0] ?? 0, v[1] ?? 0)
    const [bx, by] = apply(m, v[2] ?? 0, v[3] ?? 0)
    annot.put('Rect', [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)])
  }
  const points = (arr: Mupdf.PDFObject): Mupdf.PDFObject => {
    const out = doc.newArray()
    for (let i = 0; i + 1 < arr.length; i += 2) {
      const [x, y] = apply(m, arr.get(i).asNumber(), arr.get(i + 1).asNumber())
      out.push(x)
      out.push(y)
    }
    return out
  }
  for (const k of POINT_KEYS) {
    const v = annot.get(k)
    if (v.isArray()) annot.put(k, points(v))
  }
  const ink = annot.get('InkList')
  if (ink.isArray()) {
    const out = doc.newArray()
    ink.forEach((stroke) => {
      if (stroke.isArray()) out.push(points(stroke))
    })
    annot.put('InkList', out)
  }
}

/**
 * Resizes a page to `width` × `height` points as it is shown (its /Rotate
 * stays): the content is scaled to fit and centred, and annotations and
 * links move with it.
 */
export function resizePage(doc: Mupdf.PDFDocument, index: number, width: number, height: number): void {
  const page = doc.findPage(index)
  const turned = rotationOf(page) % 180 !== 0
  const [w, h] = turned ? [height, width] : [width, height]
  const { xobj, box } = wrapPage(doc, page)
  const m = fitMatrix(box, w, h)
  page.put('Contents', doc.addStream(`q ${cm(m)} /PaperTidyPage Do Q`, {}))
  page.put('Resources', doc.addObject({ XObject: { PaperTidyPage: xobj } }))
  page.put('MediaBox', [0, 0, w, h])
  for (const k of ['CropBox', 'TrimBox', 'BleedBox', 'ArtBox']) page.delete(k)
  const annots = page.get('Annots')
  if (annots.isArray())
    annots.forEach((a) => {
      if (a.isDictionary()) transformAnnotation(doc, a, m)
    })
}

/**
 * Turns a page's user space into its shown orientation: the visible box,
 * rotated by /Rotate, with its bottom-left at the origin (y up).
 */
export function displayMatrix(box: readonly number[], rotation: 0 | 90 | 180 | 270): Matrix {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = box
  switch (rotation) {
    case 0:
      return [1, 0, 0, 1, -x0, -y0]
    case 90:
      return [0, -1, 1, 0, -y0, x1]
    case 180:
      return [-1, 0, 0, -1, x1, y1]
    case 270:
      return [0, 1, -1, 0, y1, -x0]
  }
}
