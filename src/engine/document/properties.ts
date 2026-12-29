import type * as Mupdf from 'mupdf'
import { parsePdfDate, formatXmpDate } from '@shared/document/pdf-date'
import { FONT_TYPES, type DocumentProperties, type FontInfo } from '@shared/document/properties'
import { ALL_PERMISSIONS, permissionsFrom, restricts, type SecurityInfo } from '@shared/document/security'
import { pageResources } from '../content/page-content'
import { xmpReadable } from './metadata'

/**
 * Document properties (M13, D-036): Info fields, dates, version, tagging,
 * security, and the fonts each page uses. Read on the open document.
 */

const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)

function info(doc: Mupdf.PDFDocument, key: string): string {
  return doc.getMetaData(`info:${key}`) ?? ''
}

function isoDate(s: string): string | null {
  const d = parsePdfDate(s)
  return d ? formatXmpDate(d.date, d.offset ?? 0) : null
}

/** The document's security as it stands, for a document opened as `as`. */
export function securityInfo(doc: Mupdf.PDFDocument, as: 'none' | 'user' | 'owner'): SecurityInfo {
  const method = doc.getMetaData('encryption') ?? 'None'
  const encrypted = method !== 'None'
  if (!encrypted)
    return {
      encrypted: false,
      method: null,
      hasOpenPassword: false,
      permissions: ALL_PERMISSIONS,
      canChange: true
    }
  const p = doc.getTrailer().get('Encrypt').get('P')
  const permissions = p.isNumber() ? permissionsFrom(p.asNumber() | 0) : ALL_PERMISSIONS
  return {
    encrypted,
    method,
    hasOpenPassword: doc.needsPassword(),
    permissions,
    // Changing security needs the permissions password, unless nothing is restricted.
    canChange: as === 'owner' || !restricts(permissions)
  }
}

export function documentProperties(
  doc: Mupdf.PDFDocument,
  as: 'none' | 'user' | 'owner'
): DocumentProperties {
  const root = doc.getTrailer().get('Root')
  const markInfo = root.get('MarkInfo')
  const marked =
    markInfo.isDictionary() && markInfo.get('Marked').isBoolean() && markInfo.get('Marked').asBoolean()
  return {
    title: info(doc, 'Title'),
    author: info(doc, 'Author'),
    subject: info(doc, 'Subject'),
    keywords: info(doc, 'Keywords'),
    creator: info(doc, 'Creator'),
    producer: info(doc, 'Producer'),
    created: isoDate(info(doc, 'CreationDate')),
    modified: isoDate(info(doc, 'ModDate')),
    version: doc.getMetaData('format') ?? 'PDF',
    hasXmp: root.get('Metadata').isStream(),
    xmpReadable: xmpReadable(doc),
    tagged: marked || root.get('StructTreeRoot').isDictionary(),
    security: securityInfo(doc, as)
  }
}

function fontFile(desc: Mupdf.PDFObject): boolean {
  return desc.isDictionary() && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => desc.get(k).isStream())
}

function describeFont(font: Mupdf.PDFObject): Omit<FontInfo, 'pages'> {
  const sub = nameOf(font.get('Subtype')) ?? ''
  const base = nameOf(font.get('BaseFont')) ?? nameOf(font.get('Name')) ?? ''
  const subset = /^[A-Z]{6}\+/.test(base)
  const name = (subset ? base.slice(7) : base) || (sub === 'Type3' ? 'Type 3 font' : 'Unnamed font')
  let embedded: boolean
  let type = FONT_TYPES[sub] ?? sub
  if (sub === 'Type3') embedded = true
  else if (sub === 'Type0') {
    const desc = font.get('DescendantFonts')
    const d = desc.isArray() && desc.length > 0 ? desc.get(0) : desc
    const cid = d.isDictionary() ? nameOf(d.get('Subtype')) : null
    if (cid === 'CIDFontType2') type = 'Type 0 (CID TrueType)'
    else if (cid === 'CIDFontType0') type = 'Type 0 (CID CFF)'
    embedded = d.isDictionary() && fontFile(d.get('FontDescriptor'))
  } else embedded = fontFile(font.get('FontDescriptor'))
  return { name, type, embedded, subset }
}

const MAX_DEPTH = 8

/** The fonts used on pages [from, to), by object number (direct fonts get negative ids). */
export function fontsOnPages(
  doc: Mupdf.PDFDocument,
  from: number,
  to: number
): (FontInfo & { readonly id: number })[] {
  const found = new Map<number, Omit<FontInfo, 'pages'> & { pages: Set<number> }>()
  let direct = -1
  const visit = (res: Mupdf.PDFObject, page: number, depth: number, seen: Set<number>): void => {
    if (!res.isDictionary()) return
    const fonts = res.get('Font')
    if (fonts.isDictionary())
      fonts.forEach((f) => {
        if (!f.isDictionary()) return
        const id = f.isIndirect() ? f.asIndirect() : direct--
        let entry = found.get(id)
        if (!entry) {
          entry = { ...describeFont(f), pages: new Set() }
          found.set(id, entry)
        }
        entry.pages.add(page)
      })
    if (depth >= MAX_DEPTH) return
    const xo = res.get('XObject')
    if (xo.isDictionary())
      xo.forEach((x) => {
        if (!x.isStream() || nameOf(x.get('Subtype')) !== 'Form') return
        const id = x.isIndirect() ? x.asIndirect() : -1
        if (id >= 0 && seen.has(id)) return
        visit(x.get('Resources'), page, depth + 1, id >= 0 ? new Set([...seen, id]) : seen)
      })
  }
  const end = Math.min(to, doc.countPages())
  for (let p = Math.max(0, from); p < end; p++) visit(pageResources(doc, p), p, 0, new Set())
  return [...found].map(([id, f]) => ({ ...f, id, pages: [...f.pages].sort((a, b) => a - b) }))
}
