import type * as Mupdf from 'mupdf'
import {
  BYTE_RANGE_NAME,
  pdfDate,
  SIGNATURE_BYTES,
  type SignatureDetails,
  type SignatureTarget
} from '../../shared/signing/digital-signatures'
import { findWidget } from '../forms/fill'
import { fontObject, loadFont } from '../content/fonts'
import { appearanceMatrix, payloadContent, putRect } from '../annotations/signatures'

/**
 * Digital signature fields (M9, D-007). MuPDF writes the field, its
 * appearance and a signature dictionary with placeholders; main fills them
 * in (shared/digital-signatures). Preparing always works on a document
 * opened just for it from the bytes to sign, and saves it incrementally:
 * the first incremental save after opening is the one MuPDF gets right
 * (D-003).
 */

export type PrepareProblem =
  | 'FIELD_NOT_FOUND'
  | 'NOT_A_SIGNATURE_FIELD'
  | 'ALREADY_SIGNED'
  | 'NO_SUCH_PAGE'
  | 'FIELD_READ_ONLY'
  | 'BAD_VALUE'

/** The field a widget belongs to: itself when it holds /T, else its parent. */
function fieldOf(widget: Mupdf.PDFObject): Mupdf.PDFObject {
  return widget.get('T').isNull() && !widget.get('Parent').isNull() ? widget.get('Parent') : widget
}

/** Why `target` can't be signed, or null. */
export function checkTarget(doc: Mupdf.PDFDocument, target: SignatureTarget): PrepareProblem | null {
  if (!Number.isInteger(target.page) || target.page < 0 || target.page >= doc.countPages())
    return 'NO_SUCH_PAGE'
  if (target.kind === 'new') {
    const [x0, y0, x1, y1] = target.rect
    return [x0, y0, x1, y1].every(Number.isFinite) && x1 - x0 >= 8 && y1 - y0 >= 8 ? null : 'BAD_VALUE'
  }
  const w = findWidget(doc, target.page, target.widget)
  if (!w) return 'FIELD_NOT_FOUND'
  if (w.getFieldType() !== 'signature') return 'NOT_A_SIGNATURE_FIELD'
  const field = fieldOf(w.getObject())
  if (!field.get('V').isNull()) return 'ALREADY_SIGNED'
  const ff = field.getInheritable('Ff')
  if (ff.isNumber() && (Math.round(ff.asNumber()) & 1) !== 0) return 'FIELD_READ_ONLY'
  return null
}

const fmt = (v: number): string => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1e3) / 1e3))

/**
 * The visible box: the M7 signature (or the name, large) on the left, and
 * "Digitally signed by", the date, reason and location on the right, in
 * Helvetica. A box much taller than wide stacks them instead.
 */
function appearance(
  doc: Mupdf.PDFDocument,
  w: number,
  h: number,
  d: SignatureDetails
): { stream: string; resources: Mupdf.PDFObject } {
  const font = loadFont({ kind: 'standard', name: 'Helvetica' })
  const details = [
    `Digitally signed by ${d.name}`,
    `Date: ${d.dateText}`,
    ...(d.reason ? [`Reason: ${d.reason}`] : []),
    ...(d.location ? [`Location: ${d.location}`] : [])
  ]
  const pad = Math.min(4, w * 0.04, h * 0.04)
  const stacked = h > w * 0.75
  const left = stacked
    ? { x: pad, y: h / 2, w: w - 2 * pad, h: h / 2 - pad }
    : { x: pad, y: pad, w: w / 2 - 1.5 * pad, h: h - 2 * pad }
  const right = stacked
    ? { x: pad, y: pad, w: w - 2 * pad, h: h / 2 - pad }
    : { x: w / 2 + 0.5 * pad, y: pad, w: w / 2 - 1.5 * pad, h: h - 2 * pad }
  const ops: string[] = []
  const xobjects: Record<string, Mupdf.PDFObject> = {}

  if (d.image) {
    // Fitted into the left part, keeping its proportions, centred.
    const p = d.image
    const k = Math.min(left.w / p.width, left.h / p.height)
    const dx = left.x + (left.w - p.width * k) / 2
    const dy = left.y + (left.h - p.height * k) / 2
    const c = payloadContent(doc, p)
    xobjects.Sig = doc.addStream(c.stream, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, p.width, p.height],
      Resources: c.resources
    })
    ops.push(`q ${fmt(k)} 0 0 ${fmt(k)} ${fmt(dx)} ${fmt(dy)} cm /Sig Do Q`)
  } else {
    const size = Math.max(4, Math.min(left.h * 0.5, (left.w / Math.max(1, font.width(d.name, 1))) * 0.95))
    const y = left.y + (left.h - size * 0.7) / 2
    ops.push(`BT /F1 ${fmt(size)} Tf 0 g ${fmt(left.x)} ${fmt(y)} Td ${font.encode(d.name)} Tj ET`)
  }
  // Details: one size for every line, as large as fits (at most 10 pt).
  const widest = Math.max(...details.map((s) => font.width(s, 1)))
  const size = Math.max(3, Math.min(10, right.w / Math.max(1, widest), right.h / (details.length * 1.2)))
  const top = right.y + right.h - (right.h - details.length * size * 1.2) / 2
  details.forEach((s, i) => {
    const y = top - (i + 1) * size * 1.2 + size * 0.25
    ops.push(`BT /F1 ${fmt(size)} Tf 0 g ${fmt(right.x)} ${fmt(y)} Td ${font.encode(s)} Tj ET`)
  })
  const resources = doc.addObject({
    Font: { F1: fontObject(doc, font, [d.name, ...details].join('')) },
    ...(d.image ? { XObject: xobjects } : {})
  })
  return { stream: ops.join('\n'), resources }
}

/** "Signature 1", "Signature 2"…: the first name no field has. */
function freeName(doc: Mupdf.PDFDocument): string {
  const taken = new Set<string>()
  for (let p = 0; p < doc.countPages(); p++)
    for (const w of doc.loadPage(p).getWidgets()) taken.add(w.getName())
  let n = 1
  while (taken.has(`Signature ${n}`)) n++
  return `Signature ${n}`
}

/**
 * A new signature field drawn at `rect` (page space). Not through the form
 * designer's addField: its update() makes MuPDF's own appearance, with an
 * embedded font that the signed file would carry unused.
 */
function newSignatureField(doc: Mupdf.PDFDocument, pageIndex: number, rect: readonly number[]): number {
  const root = doc.getTrailer().get('Root')
  let form = root.get('AcroForm')
  if (!form.isDictionary()) {
    form = doc.addObject(doc.newDictionary())
    root.put('AcroForm', form)
  }
  if (!form.get('Fields').isArray()) form.put('Fields', doc.newArray())
  const name = freeName(doc)
  const page = doc.loadPage(pageIndex)
  const obj = page.createAnnotation('Widget').getObject()
  obj.put('FT', doc.newName('Sig'))
  obj.put('T', doc.newString(name))
  putRect(page, obj, rect)
  form.get('Fields').push(obj)
  return obj.asIndirect()
}

/**
 * Adds the signature to `doc` (opened from the bytes to sign) and returns
 * the incremental update: the original bytes, untouched, plus the field,
 * its appearance and the signature dictionary with its placeholders.
 * Call checkTarget first.
 */
export function prepareSignature(
  doc: Mupdf.PDFDocument,
  target: SignatureTarget,
  details: SignatureDetails,
  size = SIGNATURE_BYTES
): Uint8Array {
  const pageIndex = target.page
  const widgetId = target.kind === 'field' ? target.widget : newSignatureField(doc, pageIndex, target.rect)
  const widget = findWidget(doc, pageIndex, widgetId)
  if (!widget) throw new Error('The signature field is missing.')
  const obj = widget.getObject()
  const field = fieldOf(obj)

  const sig = doc.addObject({
    Type: doc.newName('Sig'),
    Filter: doc.newName('Adobe.PPKLite'),
    SubFilter: doc.newName('adbe.pkcs7.detached'),
    ByteRange: [0, doc.newName(BYTE_RANGE_NAME), doc.newName(BYTE_RANGE_NAME), doc.newName(BYTE_RANGE_NAME)],
    Contents: doc.newByteString(new Uint8Array(size)),
    M: doc.newString(pdfDate(new Date(details.signingTime))),
    Name: doc.newString(details.name)
  })
  if (details.reason) sig.put('Reason', doc.newString(details.reason))
  if (details.location) sig.put('Location', doc.newString(details.location))
  if (details.contactInfo) sig.put('ContactInfo', doc.newString(details.contactInfo))
  field.put('V', sig)

  // The appearance, in the box as it shows on screen; written directly (D-003: setters rebuild it).
  const page = doc.loadPage(pageIndex)
  const [x0, y0, x1, y1] = widget.getBounds()
  const w = Math.max(1, x1 - x0)
  const h = Math.max(1, y1 - y0)
  const look = appearance(doc, w, h, details)
  const form = doc.addStream(look.stream, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, w, h],
    Matrix: [...appearanceMatrix(page.getTransform(), 0)],
    Resources: look.resources
  })
  obj.put('AP', doc.addObject({ N: form }))
  putRect(page, obj, [x0, y0, x1, y1])
  // Printable, and locked against moving or deleting in other apps (as Acrobat writes it).
  obj.put('F', 4 | 128)

  const form0 = doc.getTrailer().get('Root', 'AcroForm')
  // SignaturesExist | AppendOnly: other apps must save incrementally from now on.
  form0.put('SigFlags', 3)
  return doc.saveToBuffer('incremental').asUint8Array().slice()
}
