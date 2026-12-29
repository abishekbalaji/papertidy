import { saveOutput } from '../core/output'
import type * as Mupdf from 'mupdf'
import { latin1 } from '../../shared/signing/digital-signatures'
import {
  checkable,
  type ApplyOptions,
  type RedactionReport,
  type Remaining,
  type SanitizeOptions
} from '../../shared/redaction/redaction'
import { mupdfModule } from '../annotations/annotations'
import { applyAllMarks } from './redact'
import { sanitize } from './sanitize'

/**
 * Checking a redaction (M10): after applying, every marked string is looked
 * for again, everywhere a reader or a tool could find it: the text of
 * every page (off-page too), comments, document properties, bookmarks,
 * and the file's decompressed bytes (as Latin-1 and UTF-16, plain or hex).
 */

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const bare = (s: string): string => s.replace(/\s+/g, '')

const hexOf = (bytes: Iterable<number>): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

function utf16Hex(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).padStart(4, '0')
  return out
}

function openPdf(bytes: Uint8Array, password: string | undefined): Mupdf.PDFDocument {
  const doc = mupdfModule().Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  if (doc.needsPassword() && password) doc.authenticatePassword(password)
  return doc
}

/** Where each of `strings` can still be found in the saved file `bytes`. */
export function findRemaining(
  bytes: Uint8Array,
  password: string | undefined,
  strings: readonly string[]
): Remaining[] {
  const out: Remaining[] = []
  if (strings.length === 0) return out
  const doc = openPdf(bytes, password)
  try {
    const places: { where: string; text: string }[] = []
    for (let i = 0; i < doc.countPages(); i++) {
      places.push({ where: `page ${i + 1}`, text: doc.loadPage(i).toStructuredText('clip=no').asText() })
      const annots = doc.findPage(i).get('Annots')
      if (annots.isArray())
        annots.forEach((a) => {
          for (const k of ['Contents', 'T', 'RC', 'TU', 'V']) {
            const v = a.getInheritable(k)
            if (v.isString())
              places.push({ where: `an annotation or field on page ${i + 1}`, text: v.asString() })
          }
        })
    }
    const info = doc.getTrailer().get('Info')
    if (info.isDictionary())
      info.forEach((v) => {
        if (v.isString()) places.push({ where: 'document properties', text: v.asString() })
      })
    const walk = (items: ReturnType<Mupdf.PDFDocument['loadOutline']>, depth: number): void => {
      if (!items || depth > 32) return
      for (const it of items) {
        places.push({ where: 'a bookmark', text: it.title ?? '' })
        walk(it.down ?? null, depth + 1)
      }
    }
    walk(doc.loadOutline(), 0)
    const raw = latin1(doc.saveToBuffer('decompress').asUint8Array())
    const lower = raw.toLowerCase()
    for (const s of strings) {
      const where = new Set<string>()
      for (const p of places)
        if (squash(p.text).includes(s) || bare(p.text).includes(bare(s))) where.add(p.where)
      if (where.size === 0) {
        const forms = [s, String.fromCharCode(...Array.from(s, (c) => c.charCodeAt(0) & 0xff))]
        const inBytes =
          forms.some((f) => raw.includes(f)) ||
          lower.includes(hexOf(Array.from(s, (c) => c.charCodeAt(0) & 0xff))) ||
          lower.includes(utf16Hex(s)) ||
          raw.includes(Array.from(s, (c) => `\u0000${c}`).join(''))
        if (inBytes) where.add('the file’s data')
      }
      for (const w of where) out.push({ text: s, where: w })
    }
  } finally {
    doc.destroy()
  }
  return out
}

export interface RedactRequest {
  /** Apply the marks with these options; null to leave marks alone (sanitize only). */
  readonly apply: ApplyOptions | null
  readonly sanitize: SanitizeOptions
  /** More strings to check afterwards (e.g. search terms). */
  readonly check?: readonly string[]
}

/**
 * The redaction job: applies the marks, sanitizes, saves as a full
 * rewrite with garbage collection (never incremental: old revisions would
 * keep the content), and checks the result.
 */
export function redactDocument(
  bytes: Uint8Array,
  password: string | undefined,
  req: RedactRequest,
  onPage?: (done: number, total: number) => void
): { bytes: Uint8Array; report: RedactionReport } {
  const doc = openPdf(bytes, password)
  try {
    const applied = req.apply
      ? applyAllMarks(doc, req.apply)
      : { marks: 0, pages: 0, annotationsRemoved: 0, texts: [] as string[] }
    const counts = sanitize(doc, req.sanitize, onPage)
    const out = saveOutput(doc, password, 'garbage=compact,compress')
    const checked = checkable([...applied.texts, ...(req.check ?? [])])
    const { hiddenKept, ...sanitized } = counts
    return {
      bytes: out,
      report: {
        marks: applied.marks,
        pages: applied.pages,
        annotationsRemoved: applied.annotationsRemoved,
        sanitized,
        hiddenKept,
        checked,
        remaining: findRemaining(out, password, checked)
      }
    }
  } finally {
    doc.destroy()
  }
}
