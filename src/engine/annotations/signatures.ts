import type * as Mupdf from 'mupdf'
import { turnedBox, type SignatureKind, type SignaturePayload } from '../../shared/signing/signatures'
import { mupdfModule } from './annotations'

/**
 * Visual signatures (M7): Stamp annotations whose appearance PaperTidy writes
 * itself (S30) — vector strokes, or the picture as an image XObject with its
 * transparency — marked `/FolioSig << /Rot deg >>` so they can be found
 * again (rotation, flatten on save, S31). MuPDF never rebuilds them: /Rect
 * and the appearance are written directly, never through setters that mark
 * the appearance stale.
 */

type Pt = readonly [number, number]

const fmt = (v: number): string => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1e4) / 1e4))

/** Page-space point → PDF user space (the inverse of the page transform). */
function toUser(m: Mupdf.Matrix, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = m
  const det = a * d - b * c || 1
  return [((x - e) * d - (y - f) * c) / det, ((y - f) * a - (x - e) * b) / det]
}

/** The appearance's content stream and resources, in a payload.width × payload.height box (y up). */
export function payloadContent(
  doc: Mupdf.PDFDocument,
  p: SignaturePayload
): { stream: string; resources: Mupdf.PDFObject } {
  if (p.type === 'image') {
    const img = doc.addImage(new (mupdfModule().Image)(p.png))
    return {
      stream: `q ${fmt(p.width)} 0 0 ${fmt(p.height)} 0 0 cm /Sig Do Q`,
      resources: doc.addObject({ XObject: { Sig: img } })
    }
  }
  const [r = 0, g = r, b = r] = p.color.length === 4 ? cmykToRgb(p.color) : p.color
  const lines = [`q 1 J 1 j ${fmt(p.lineWidth)} w ${fmt(r)} ${fmt(g)} ${fmt(b)} RG`]
  for (const s of p.strokes) {
    const [first, ...rest] = s
    if (!first) continue
    const at = (q: Pt): string => `${fmt(q[0])} ${fmt(p.height - q[1])}`
    // A single point is a dot: a zero-length line with round caps.
    lines.push(
      `${at(first)} m ${rest.length === 0 ? `${at(first)} l` : rest.map((q) => `${at(q)} l`).join(' ')} S`
    )
  }
  lines.push('Q')
  return { stream: lines.join('\n'), resources: doc.newDictionary() }
}

function cmykToRgb(c: readonly number[]): [number, number, number] {
  const [cc = 0, m = 0, y = 0, k = 0] = c
  return [(1 - cc) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
}

/**
 * The appearance /Matrix: the drawing upright on screen whatever the page's
 * /Rotate, turned `deg` clockwise. MuPDF maps form space → user space by
 * this matrix, then user → page space by the page transform; so the matrix
 * is flip × rotate(deg) × (page transform)⁻¹, with the scale taken out.
 */
export function appearanceMatrix(pageTransform: Mupdf.Matrix, deg: number): Mupdf.Matrix {
  const M = mupdfModule().Matrix
  const [a, b, c, d] = pageTransform
  const k = Math.sqrt(Math.abs(a * d - b * c)) || 1
  const linear: Mupdf.Matrix = [a / k, b / k, c / k, d / k, 0, 0]
  const m = M.concat(M.concat([1, 0, 0, -1, 0, 0], M.rotate(deg)), M.invert(linear))
  return m.map((v) => (Math.abs(v) < 1e-12 ? 0 : v)) as unknown as Mupdf.Matrix
}

/** Writes /Rect (page-space box → user space) directly, so MuPDF keeps the appearance. */
export function putRect(page: Mupdf.PDFPage, obj: Mupdf.PDFObject, box: readonly number[]): void {
  const m = page.getTransform()
  const p0 = toUser(m, box[0] ?? 0, box[1] ?? 0)
  const p1 = toUser(m, box[2] ?? 0, box[3] ?? 0)
  obj.put('Rect', [
    Math.min(p0[0], p1[0]),
    Math.min(p0[1], p1[1]),
    Math.max(p0[0], p1[0]),
    Math.max(p0[1], p1[1])
  ])
}

const normDeg = (d: number): number => {
  const r = Math.round(d * 100) / 100
  return ((r % 360) + 360) % 360
}

/**
 * Places a signature: `width` points wide (before turning), centred on
 * `center` (page space), turned `rotation` degrees clockwise. Returns its id.
 */
export function addSignature(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  opts: {
    readonly kind: SignatureKind
    readonly payload: SignaturePayload
    readonly center: Pt
    readonly width: number
    readonly rotation: number
    readonly author: string
  }
): number {
  const page = doc.loadPage(pageIndex)
  const a = page.createAnnotation('Stamp')
  const now = new Date()
  a.setAuthor(opts.author)
  a.setCreationDate(now)
  a.setModificationDate(now)
  a.update()
  // From here on, only direct writes: no setter may mark the appearance stale.
  const obj = a.getObject()
  const p = opts.payload
  const deg = normDeg(opts.rotation)
  const { stream, resources } = payloadContent(doc, p)
  const form = doc.addStream(stream, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, p.width, p.height],
    Matrix: [...appearanceMatrix(page.getTransform(), deg)],
    Resources: resources
  })
  obj.put('AP', doc.addObject({ N: form }))
  obj.put('Name', doc.newName('FolioSignature'))
  obj.put('Contents', doc.newString(opts.kind === 'initials' ? 'Initials' : 'Signature'))
  obj.put('FolioSig', doc.addObject({ Rot: deg, Kind: doc.newName(opts.kind) }))
  obj.put(
    'NM',
    doc.newString(`papertidy-sig-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
  )
  putRect(page, obj, turnedBox(opts.center, opts.width, (opts.width * p.height) / p.width, deg))
  return obj.asIndirect()
}

/** Is this annotation one of PaperTidy's signatures? */
export function isSignature(a: Mupdf.PDFAnnotation): boolean {
  return a.getType() === 'Stamp' && a.getObject().get('FolioSig').isDictionary()
}

/** A signature's rotation (degrees clockwise), or null for anything else. */
export function signatureRotation(a: Mupdf.PDFAnnotation): number | null {
  if (!isSignature(a)) return null
  const r = a.getObject().get('FolioSig', 'Rot')
  return r.isNumber() ? r.asNumber() : 0
}

/** Turns a signature to `rotation` degrees clockwise about its centre, keeping its size. */
export function rotateSignature(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  rotation: number
): void {
  const page = doc.loadPage(pageIndex)
  const a = page.getAnnotations().find((x) => x.getObject().asIndirect() === id)
  if (!a || !isSignature(a)) return
  const obj = a.getObject()
  const form = obj.get('AP', 'N')
  const bbox = form.get('BBox')
  const w = bbox.get(2).asNumber() - bbox.get(0).asNumber()
  const h = bbox.get(3).asNumber() - bbox.get(1).asNumber()
  const from = signatureRotation(a) ?? 0
  const [x0, y0, x1, y1] = a.getBounds()
  const unit = turnedBox([0, 0], w, h, from)
  const scale = (x1 - x0) / (unit[2] - unit[0] || 1)
  const deg = normDeg(rotation)
  form.put('Matrix', [...appearanceMatrix(page.getTransform(), deg)])
  obj.get('FolioSig').put('Rot', deg)
  putRect(page, obj, turnedBox([(x0 + x1) / 2, (y0 + y1) / 2], w * scale, h * scale, deg))
  obj.put('M', doc.newString(pdfDate(new Date())))
}

function pdfDate(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}
