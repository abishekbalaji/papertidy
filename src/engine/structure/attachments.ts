import type * as Mupdf from 'mupdf'
import type { AttachmentInfo, AttachmentRef } from '@shared/document/structure'
import { pdfDate } from '@shared/signing/digital-signatures'

/**
 * Attachments (M16, D-039): files in the /EmbeddedFiles name tree, and file
 * attachment annotations on pages. Filespecs are built by hand:
 * `addEmbeddedFile` leaves a journal operation open, and
 * `getFilespecParams` reports a pointer for the size (S73).
 */

const str = (o: Mupdf.PDFObject): string | null => (o.isString() ? o.asString() : null)

/**
 * The /EmbeddedFiles name tree, by key (empty when there is none). Walked
 * here, not by MuPDF's `getEmbeddedFiles`: a tree that contains itself sent
 * that round until the engine stopped (D-047). Each node counts once.
 */
export function embeddedFiles(doc: Mupdf.PDFDocument): Record<string, Mupdf.PDFObject> {
  const out: Record<string, Mupdf.PDFObject> = {}
  const seen = new Set<number>()
  const waiting = [doc.getTrailer().get('Root', 'Names', 'EmbeddedFiles')]
  for (let node = waiting.pop(); node; node = waiting.pop()) {
    if (node.isIndirect()) {
      const id = node.asIndirect()
      if (seen.has(id)) continue
      seen.add(id)
    }
    if (!node.isDictionary()) continue
    const names = node.get('Names')
    for (let i = 0; names.isArray() && i + 1 < names.length; i += 2) {
      const key = str(names.get(i))
      if (key !== null) out[key] = names.get(i + 1)
    }
    const kids = node.get('Kids')
    // Last first, so they come off in the tree's order.
    for (let i = kids.isArray() ? kids.length - 1 : -1; i >= 0; i--) waiting.push(kids.get(i))
  }
  return out
}

/** A PDF date (D:YYYYMMDDHHmmSS and an optional Z or ±HH'mm') as ISO, or null. */
function isoDate(o: Mupdf.PDFObject): string | null {
  const s = str(o)
  const m = s?.match(/^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([+-])(\d{2})'?(\d{2})?'?)?/)
  if (!m) return null
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', sign, oh = '0', om = '0'] = m
  const offset = sign ? (sign === '+' ? 1 : -1) * (Number(oh) * 60 + Number(om)) : 0
  const t =
    Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se)) - offset * 60_000
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** The embedded stream of a filespec (UF preferred, as the spec says). */
function stream(spec: Mupdf.PDFObject): Mupdf.PDFObject | null {
  const ef = spec.get('EF')
  if (!ef.isDictionary()) return null
  for (const k of ['UF', 'F', 'DOS', 'Mac', 'Unix']) {
    const s = ef.get(k)
    if (s.isStream()) return s
  }
  return null
}

function describe(spec: Mupdf.PDFObject, fallback: string): Omit<AttachmentInfo, 'ref' | 'page'> {
  const s = stream(spec)
  // get() on a PDF null object throws in MuPDF.js, so check each level.
  const p = s?.get('Params')
  const params = p?.isDictionary() ? p : null
  const size = params?.get('Size')
  const subtype = s?.get('Subtype')
  return {
    name: str(spec.get('UF')) ?? str(spec.get('F')) ?? fallback,
    description: str(spec.get('Desc')),
    size: size?.isNumber() ? size.asNumber() : null,
    mime: subtype?.isName() ? subtype.asName() : null,
    created: params ? isoDate(params.get('CreationDate')) : null,
    modified: params ? isoDate(params.get('ModDate')) : null,
    embedded: s !== null
  }
}

/** Document attachments, then file attachment annotations in page order. */
export function listAttachments(doc: Mupdf.PDFDocument): AttachmentInfo[] {
  const out: AttachmentInfo[] = []
  const files = embeddedFiles(doc)
  for (const key of Object.keys(files).sort((a, b) => a.localeCompare(b))) {
    const spec = files[key]
    if (spec?.isDictionary()) out.push({ ref: { kind: 'document', key }, page: null, ...describe(spec, key) })
  }
  for (let p = 0; p < doc.countPages(); p++) {
    const annots = doc.findPage(p).get('Annots')
    if (!annots.isArray()) continue
    for (let i = 0; i < annots.length; i++) {
      const a = annots.get(i)
      if (!a.isDictionary() || a.get('Subtype').toString() !== '/FileAttachment') continue
      const spec = a.get('FS')
      if (!spec.isDictionary()) continue
      const id = a.isIndirect() ? a.asIndirect() : -1
      const info = describe(spec, 'attachment')
      out.push({
        ref: { kind: 'annotation', page: p, id },
        page: p,
        ...info,
        description: info.description ?? str(a.get('Contents'))
      })
    }
  }
  return out
}

function specOf(doc: Mupdf.PDFDocument, ref: AttachmentRef): Mupdf.PDFObject | null {
  if (ref.kind === 'document') return embeddedFiles(doc)[ref.key] ?? null
  if (ref.page < 0 || ref.page >= doc.countPages()) return null
  const annots = doc.findPage(ref.page).get('Annots')
  if (!annots.isArray()) return null
  for (let i = 0; i < annots.length; i++) {
    const a = annots.get(i)
    if (a.isIndirect() && a.asIndirect() === ref.id) return a.get('FS')
  }
  return null
}

/** The attachment's bytes, or null when it isn't there (or not embedded). */
export function attachmentBytes(doc: Mupdf.PDFDocument, ref: AttachmentRef): Uint8Array | null {
  const spec = specOf(doc, ref)
  const s = spec?.isDictionary() ? stream(spec) : null
  // Read the embedded stream itself, the same way for document attachments and an annotation's /FS.
  return s ? s.readStream().asUint8Array().slice() : null
}

/** A name not yet in /EmbeddedFiles: "data.csv", then "data (2).csv"… */
export function uniqueName(doc: Mupdf.PDFDocument, name: string): string {
  const taken = new Set(Object.keys(embeddedFiles(doc)))
  if (!taken.has(name)) return name
  const dot = name.lastIndexOf('.')
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 2; ; n++) {
    const next = `${base} (${n})${ext}`
    if (!taken.has(next)) return next
  }
}

/** Adds a document attachment; returns the name it got. */
export function addAttachment(
  doc: Mupdf.PDFDocument,
  a: { readonly name: string; readonly mime: string; readonly bytes: Uint8Array; readonly modified: number },
  now: Date
): string {
  const name = uniqueName(doc, a.name)
  const ef = doc.addStream(a.bytes, {
    Type: doc.newName('EmbeddedFile'),
    Subtype: doc.newName(a.mime || 'application/octet-stream'),
    Params: {
      Size: a.bytes.length,
      CreationDate: doc.newString(pdfDate(now)),
      ModDate: doc.newString(pdfDate(new Date(a.modified)))
    }
  })
  const spec = doc.addObject({
    Type: doc.newName('Filespec'),
    F: doc.newString(name),
    UF: doc.newString(name),
    EF: { F: ef, UF: ef }
  })
  doc.insertEmbeddedFile(name, spec)
  return name
}

export function removeAttachment(doc: Mupdf.PDFDocument, key: string): void {
  doc.deleteEmbeddedFile(key)
}
