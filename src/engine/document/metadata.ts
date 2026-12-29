import type * as Mupdf from 'mupdf'
import { formatPdfDate, formatXmpDate, parsePdfDate } from '@shared/document/pdf-date'
import type { EditableMetadata } from '@shared/document/properties'
import { updateXmp } from './xmp'

/**
 * Editing metadata (M13, D-036): the Info dictionary and the XMP packet
 * change together, so readers that look at either see the same title,
 * author, subject and keywords. The modified date is set in both. Runs
 * inside a journal operation (one undo step).
 */

const INFO_KEYS: Readonly<Record<keyof EditableMetadata, string>> = {
  title: 'Title',
  author: 'Author',
  subject: 'Subject',
  keywords: 'Keywords'
}

/** The longest value accepted per field (Info strings have no limit; this keeps the file sane). */
export const MAX_METADATA_LENGTH = 2000

const textOf = (o: Mupdf.PDFObject): string => (o.isString() ? o.asString() : '')

/** Whether an existing XMP packet can be edited in place (else it is replaced by a new one). */
export function xmpReadable(doc: Mupdf.PDFDocument): boolean {
  const m = doc.getTrailer().get('Root').get('Metadata')
  if (!m.isStream()) return true
  const xml = new TextDecoder().decode(m.readStream().asUint8Array())
  return /<rdf:RDF\b/.test(xml) && xml.includes('</rdf:RDF>')
}

/** Writes `fields` into Info and XMP; `at` is the modification time, `offset` the writer's UTC offset (minutes). */
export function writeMetadata(
  doc: Mupdf.PDFDocument,
  fields: EditableMetadata,
  at: Date,
  offset: number
): void {
  const trailer = doc.getTrailer()
  let info = trailer.get('Info')
  if (!info.isDictionary()) {
    info = doc.addObject(doc.newDictionary())
    trailer.put('Info', info)
  }
  for (const [k, key] of Object.entries(INFO_KEYS) as [keyof EditableMetadata, string][]) {
    const v = fields[k].trim()
    if (v === '') info.delete(key)
    else info.put(key, doc.newString(v))
  }
  info.put('ModDate', doc.newString(formatPdfDate(at, offset)))

  const created = parsePdfDate(textOf(info.get('CreationDate')))
  const root = trailer.get('Root')
  const meta = root.get('Metadata')
  const old = meta.isStream() ? new TextDecoder().decode(meta.readStream().asUint8Array()) : null
  const { xml } = updateXmp(old, {
    title: fields.title.trim(),
    author: fields.author.trim(),
    subject: fields.subject.trim(),
    keywords: fields.keywords.trim(),
    producer: textOf(info.get('Producer')),
    creatorTool: textOf(info.get('Creator')),
    created: created ? formatXmpDate(created.date, created.offset ?? 0) : null,
    modified: formatXmpDate(at, offset)
  })
  const bytes = new TextEncoder().encode(xml)
  if (meta.isStream()) {
    meta.writeStream(bytes)
    meta.delete('Filter')
    meta.delete('DecodeParms')
  } else {
    root.put('Metadata', doc.addStream(bytes, { Type: doc.newName('Metadata'), Subtype: doc.newName('XML') }))
  }
}
