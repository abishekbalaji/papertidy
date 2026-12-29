import type * as Mupdf from 'mupdf'
import { concatMatrix, IDENTITY, unitBox, walkOperations, type Matrix, type MarkedContent } from './gstate'
import { parseContent, type Operation } from './parse'
import { concat, spliceOperations, text } from './write'

/**
 * A page's content as one operation list (D-008). /Contents may be several
 * streams, and an operation may even straddle two of them, so they are read
 * as one buffer (joined by a newline) with each stream's range remembered.
 */
export interface PageContent {
  /** The /Contents streams, in order. */
  readonly streams: readonly Mupdf.PDFObject[]
  readonly bytes: Uint8Array
  /** Where each stream starts in `bytes` (and ends: the next start − 1, the joining newline). */
  readonly starts: readonly number[]
  readonly ops: readonly Operation[]
}

function contentStreams(pageObj: Mupdf.PDFObject): Mupdf.PDFObject[] {
  const c = pageObj.get('Contents')
  if (c.isArray()) {
    const out: Mupdf.PDFObject[] = []
    c.forEach((s) => {
      if (s.isStream()) out.push(s)
    })
    return out
  }
  return c.isStream() ? [c] : []
}

/** Reads and parses a page's content. Throws ContentSyntaxError when it can't be parsed. */
export function readPageContent(doc: Mupdf.PDFDocument, pageIndex: number): PageContent {
  const streams = contentStreams(doc.findPage(pageIndex))
  const parts: Uint8Array[] = []
  const starts: number[] = []
  let at = 0
  for (const s of streams) {
    const b = s.readStream().asUint8Array()
    starts.push(at)
    parts.push(b, text('\n'))
    at += b.length + 1
  }
  const bytes = concat(parts)
  return { streams, bytes, starts, ops: parseContent(bytes) }
}

/**
 * Writes `changes` (operation index → new bytes, empty to delete) into the
 * page. Changed streams are replaced by new stream objects, never edited in
 * place, since another page may share them. When a change straddles two
 * streams, the page gets one new stream with everything.
 */
export function writePageContent(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  pc: PageContent,
  changes: ReadonlyMap<number, Uint8Array>
): void {
  const page = doc.findPage(pageIndex)
  const ends = pc.starts.map((s, k) => (pc.starts[k + 1] ?? pc.bytes.length) - 1)
  const streamOf = (op: Operation): number => {
    for (let k = 0; k < pc.starts.length; k++)
      if (op.start >= (pc.starts[k] ?? 0) && op.end <= (ends[k] ?? 0)) return k
    return -1
  }
  const byStream = new Map<number, Map<number, Uint8Array>>()
  let straddles = pc.streams.length === 0
  for (const [index, bytes] of changes) {
    const op = pc.ops[index]
    if (!op) continue
    const k = streamOf(op)
    if (k < 0) straddles = true
    else {
      const m = byStream.get(k) ?? new Map<number, Uint8Array>()
      m.set(index, bytes)
      byStream.set(k, m)
    }
  }
  if (straddles) {
    page.put('Contents', doc.addStream(spliceOperations(pc.bytes, pc.ops, changes), {}))
    return
  }
  const list = doc.newArray()
  pc.streams.forEach((s, k) => {
    const mine = byStream.get(k)
    if (!mine) {
      list.push(s)
      return
    }
    // Operations of this stream, with offsets relative to it.
    const base = pc.starts[k] ?? 0
    const local = pc.bytes.subarray(base, ends[k])
    const shifted = pc.ops.map((op) => ({ ...op, start: op.start - base, end: op.end - base }))
    list.push(doc.addStream(spliceOperations(local, shifted, mine), {}))
  })
  page.put('Contents', list.length === 1 ? list.get(0) : list)
}

/** The page's resources, inherited from /Pages if it has none of its own. */
export function pageResources(doc: Mupdf.PDFDocument, pageIndex: number): Mupdf.PDFObject {
  return doc.findPage(pageIndex).getInheritable('Resources')
}

/**
 * The page's own resource dictionary, to add to: copied first (shallowly)
 * when it is inherited or indirect, since other pages may share it.
 */
export function ownResources(doc: Mupdf.PDFDocument, pageIndex: number): Mupdf.PDFObject {
  const page = doc.findPage(pageIndex)
  const own = page.get('Resources')
  // A direct dictionary is this page's alone; an indirect one may be shared by other pages.
  if (own.isDictionary() && !own.isIndirect()) return own
  const copy = doc.newDictionary()
  const from = own.isDictionary() ? own : page.getInheritable('Resources')
  if (from.isDictionary())
    from.forEach((v, k) => {
      copy.put(k, v)
    })
  page.put('Resources', copy)
  return page.get('Resources')
}

/** A free name in a resource category: prefix + the first unused number. */
export function freeResourceName(resources: Mupdf.PDFObject, category: string, prefix: string): string {
  const dict = resources.get(category)
  for (let k = 0; ; k++)
    if (!dict.isDictionary() || dict.get(`${prefix}${k}`).isNull()) return `${prefix}${k}`
}

/** Adds `obj` under `category` in the page's own resources; returns its name. */
export function addResource(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  category: string,
  prefix: string,
  obj: Mupdf.PDFObject
): string {
  const res = ownResources(doc, pageIndex)
  let dict = res.get(category)
  if (!dict.isDictionary()) {
    res.put(category, doc.newDictionary())
    dict = res.get(category)
  } else if (dict.isIndirect()) {
    // Shared with other pages: give this page its own copy.
    const copy = doc.newDictionary()
    dict.forEach((v, k) => {
      copy.put(k, v)
    })
    res.put(category, copy)
    dict = res.get(category)
  }
  const name = freeResourceName(res, category, prefix)
  dict.put(name, obj)
  return name
}

export interface ImagePlacement {
  /** The operation's index in the page content; for images inside a form, the form's Do. */
  readonly index: number
  readonly kind: 'xobject' | 'inline'
  /** The XObject's resource name (null for inline images). */
  readonly name: string | null
  /** The image XObject itself (null for inline images). */
  readonly ref: Mupdf.PDFObject | null
  /** Where the unit square goes, in PDF user space. */
  readonly ctm: Matrix
  /** In the page's own content (so PaperTidy can move, delete or replace it), not inside a form. */
  readonly editable: boolean
  readonly marked: readonly MarkedContent[]
}

const MAX_FORM_DEPTH = 8

/** Every image drawn on the page, including those inside form XObjects (not editable). */
export function imagePlacements(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  pc?: PageContent
): ImagePlacement[] {
  const content = pc ?? readPageContent(doc, pageIndex)
  const out: ImagePlacement[] = []
  const visit = (
    ops: readonly Operation[],
    resources: Mupdf.PDFObject,
    start: Matrix,
    top: number | null,
    depth: number,
    seen: Set<number>
  ): void => {
    walkOperations(
      ops,
      (op, index, st) => {
        if (op.op === 'BI') {
          out.push({
            index: top ?? index,
            kind: 'inline',
            name: null,
            ref: null,
            ctm: st.ctm,
            editable: top === null,
            marked: st.marked
          })
          return
        }
        if (op.op !== 'Do') return
        const n = op.operands[0]
        if (!n || typeof n !== 'object' || !('kind' in n) || n.kind !== 'name') return
        const x = resources.get('XObject', n.name)
        if (!x.isStream()) return
        const sub = x.get('Subtype')
        if (sub.isName() && sub.asName() === 'Image') {
          out.push({
            index: top ?? index,
            kind: 'xobject',
            name: n.name,
            ref: x,
            ctm: st.ctm,
            editable: top === null,
            marked: st.marked
          })
        } else if (sub.isName() && sub.asName() === 'Form' && depth < MAX_FORM_DEPTH) {
          const id = x.isIndirect() ? x.asIndirect() : -1
          if (seen.has(id)) return
          const fm = x.get('Matrix')
          const matrix: Matrix =
            fm.isArray() && fm.length === 6
              ? (Array.from({ length: 6 }, (_, k) => fm.get(k).asNumber()) as unknown as Matrix)
              : IDENTITY
          let formOps: Operation[]
          try {
            formOps = parseContent(x.readStream().asUint8Array())
          } catch {
            return
          }
          const formRes = x.get('Resources')
          visit(
            formOps,
            formRes.isDictionary() ? formRes : resources,
            concatMatrix(matrix, st.ctm),
            top ?? index,
            depth + 1,
            new Set([...seen, id])
          )
        }
      },
      start
    )
  }
  visit(content.ops, pageResources(doc, pageIndex), IDENTITY, null, 0, new Set())
  return out
}

/** The page-space box of an image placement (MuPDF page space: rotated, y down). */
export function placementBox(pageTransform: Mupdf.Matrix, ctm: Matrix): [number, number, number, number] {
  return unitBox(concatMatrix(ctm, pageTransform))
}
