import type * as Mupdf from 'mupdf'
import type { AnnotColor, AnnotInfo, AnnotSpec } from '@shared/engine-types'

/** Types Folio can create and edit (M4). Others display and can be deleted, but not edited. */
export const EDITABLE_TYPES: ReadonlySet<string> = new Set([
  'Text',
  'FreeText',
  'Line',
  'Square',
  'Circle',
  'Polygon',
  'PolyLine',
  'Highlight',
  'Underline',
  'Squiggly',
  'StrikeOut',
  'Stamp',
  'Ink'
])

/** Not annotations in the M4 sense: links (M1), form fields (M6), and pop-ups (shown with their parent). */
const SKIPPED: ReadonlySet<string> = new Set(['Link', 'Widget', 'Popup'])

// PDF annotation flags (ISO 32000-1, table 165).
const HIDDEN = 1 << 1
const READ_ONLY = 1 << 6
const LOCKED = 1 << 7

/** Reads a property MuPDF may refuse (wrong type, damaged value) without failing the whole list. */
function safe<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}

function time(read: () => Date): number | null {
  const t = safe(() => read().getTime(), Number.NaN)
  return Number.isFinite(t) && t > 0 ? t : null
}

function textOf(obj: Mupdf.PDFObject): string | null {
  return obj.isString() ? obj.asString() : obj.isName() ? obj.asName() : null
}

const pt = (p: Mupdf.Point): [number, number] => [p[0], p[1]]

/** The annotations of a page that the renderer shows and edits, in /Annots order. */
export function readAnnotations(page: Mupdf.PDFPage, pageIndex: number): AnnotInfo[] {
  const out: AnnotInfo[] = []
  for (const a of page.getAnnotations()) {
    const type = safe(() => a.getType(), 'Unknown' as Mupdf.PDFAnnotationType) as string
    if (SKIPPED.has(type)) continue
    out.push(describe(a, type, pageIndex))
  }
  return out
}

function describe(a: Mupdf.PDFAnnotation, type: string, pageIndex: number): AnnotInfo {
  const obj = a.getObject()
  const id = obj.isIndirect() ? obj.asIndirect() : -1
  const flags = safe(() => a.getFlags(), 0)
  const locked = (flags & (READ_ONLY | LOCKED)) !== 0
  const b = safe(() => a.getBounds(), [0, 0, 0, 0] as Mupdf.Rect)
  const irt = obj.get('IRT')
  // Rounded: MuPDF hands back float32s (0.8 comes back as 0.800000011920929).
  const color = (read: () => Mupdf.AnnotColor): AnnotColor =>
    safe(() => [...read()].map((c) => Math.round(c * 1e4) / 1e4), [])
  const info: AnnotInfo = {
    id,
    page: pageIndex,
    type,
    rect: [b[0], b[1], b[2], b[3]],
    color: color(() => a.getColor()),
    interiorColor: safe(() => a.hasInteriorColor(), false) ? color(() => a.getInteriorColor()) : [],
    opacity: Math.round(safe(() => a.getOpacity(), 1) * 1e4) / 1e4,
    borderWidth: Math.round(safe(() => (a.hasBorder() ? a.getBorderWidth() : 0), 0) * 1e4) / 1e4,
    borderStyle: safe(() => (a.hasBorder() ? a.getBorderStyle() : 'Solid'), 'Solid'),
    author: safe(() => a.getAuthor(), ''),
    contents: safe(() => a.getContents(), ''),
    created: time(() => a.getCreationDate()),
    modified: time(() => a.getModificationDate()),
    icon: safe(() => (a.hasIcon() ? a.getIcon() : ''), ''),
    inReplyTo: irt.isIndirect() ? irt.asIndirect() : null,
    replyType: textOf(obj.get('RT')),
    state: textOf(obj.get('State')),
    name: textOf(obj.get('NM')) ?? '',
    flags,
    hidden: (flags & HIDDEN) !== 0,
    locked,
    editable: EDITABLE_TYPES.has(type) && !locked && id > 0,
    deletable: !locked && id > 0,
    hasPopup: !obj.get('Popup').isNull(),
    ...(safe(() => a.hasQuadPoints(), false)
      ? { quads: safe(() => a.getQuadPoints().map((q) => [...q]), []) }
      : {}),
    ...(safe(() => a.hasInkList(), false)
      ? { ink: safe(() => a.getInkList().map((s) => s.map(pt)), []) }
      : {}),
    ...(safe(() => a.hasVertices(), false) ? { vertices: safe(() => a.getVertices().map(pt), []) } : {}),
    ...(safe(() => a.hasLine(), false)
      ? (() => {
          const l = safe(() => a.getLine(), [])
          const p0 = l[0]
          const p1 = l[1]
          return p0 && p1 ? { line: [pt(p0), pt(p1)] as const } : {}
        })()
      : {}),
    ...(safe(() => a.hasLineEndingStyles(), false)
      ? { lineEndings: safe(() => a.getLineEndingStyles(), { start: 'None', end: 'None' }) }
      : {}),
    ...(type === 'FreeText'
      ? (() => {
          const da = safe(() => a.getDefaultAppearance(), null)
          return da
            ? {
                font: {
                  name: da.font,
                  size: da.size,
                  color: [...da.color].map((c) => Math.round(c * 1e4) / 1e4)
                }
              }
            : {}
        })()
      : {})
  }
  return info
}

export function isLocked(a: Mupdf.PDFAnnotation): boolean {
  return (safe(() => a.getFlags(), 0) & (READ_ONLY | LOCKED)) !== 0
}

function idOf(a: Mupdf.PDFAnnotation): number {
  const obj = a.getObject()
  return obj.isIndirect() ? obj.asIndirect() : -1
}

/** The annotations of a page with these ids (in page order). */
export function annotsById(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[]
): Mupdf.PDFAnnotation[] {
  const want = new Set(ids)
  const page = doc.loadPage(pageIndex)
  return page.getAnnotations().filter((a) => want.has(idOf(a)))
}

/** Deletes annotations and, like Acrobat, the replies that hang off them (MuPDF removes pop-ups). */
export function deleteWithReplies(doc: Mupdf.PDFDocument, pageIndex: number, ids: readonly number[]): void {
  const page = doc.loadPage(pageIndex)
  const doomed = new Set(ids)
  // Replies to replies too: grow the set until it stops changing.
  for (let grew = true; grew;) {
    grew = false
    for (const a of page.getAnnotations()) {
      const irt = a.getObject().get('IRT')
      if (irt.isIndirect() && doomed.has(irt.asIndirect()) && !doomed.has(idOf(a))) {
        doomed.add(idOf(a))
        grew = true
      }
    }
  }
  // One at a time, re-reading the list: deleting changes it (and removes pop-ups).
  for (;;) {
    const next = page.getAnnotations().find((a) => doomed.has(idOf(a)))
    if (!next) break
    page.deleteAnnotation(next)
  }
}

let nameSeq = 0

/** A unique /NM for a new annotation (XFDF import matches on it). */
function uniqueName(): string {
  nameSeq = (nameSeq + 1) % 1e6
  return `folio-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}-${nameSeq}`
}

/** Creates an annotation from a spec, with its appearance stream (rule 2). Returns its id. */
export function createAnnotation(doc: Mupdf.PDFDocument, pageIndex: number, spec: AnnotSpec): number {
  const page = doc.loadPage(pageIndex)
  const a = page.createAnnotation(spec.type)
  const now = new Date()
  a.setAuthor(spec.author)
  a.setCreationDate(now)
  a.setModificationDate(now)
  a.getObject().put('NM', doc.newString(uniqueName()))
  if (spec.contents) a.setContents(spec.contents)
  a.setColor([...spec.color] as Mupdf.AnnotColor)
  a.setOpacity(spec.opacity)
  switch (spec.type) {
    case 'Highlight':
    case 'Underline':
    case 'StrikeOut':
    case 'Squiggly':
      a.setQuadPoints(spec.quads.map((q) => [...q] as unknown as Mupdf.Quad))
      break
    case 'Square':
    case 'Circle':
      a.setRect([...spec.rect])
      a.setBorderWidth(spec.borderWidth)
      if (spec.interiorColor.length > 0) a.setInteriorColor([...spec.interiorColor] as Mupdf.AnnotColor)
      break
    case 'Line':
      a.setLine([...spec.line[0]], [...spec.line[1]])
      a.setBorderWidth(spec.borderWidth)
      a.setLineEndingStyles(lineEnding(spec.lineEndings.start), lineEnding(spec.lineEndings.end))
      break
    case 'PolyLine':
    case 'Polygon':
      a.setVertices(spec.vertices.map((v) => [v[0], v[1]] as Mupdf.Point))
      a.setBorderWidth(spec.borderWidth)
      if (spec.type === 'Polygon' && spec.interiorColor.length > 0)
        a.setInteriorColor([...spec.interiorColor] as Mupdf.AnnotColor)
      break
  }
  a.update()
  return idOf(a)
}

const LINE_ENDINGS: readonly Mupdf.PDFAnnotationLineEndingStyle[] = [
  'None',
  'Square',
  'Circle',
  'Diamond',
  'OpenArrow',
  'ClosedArrow',
  'Butt',
  'ROpenArrow',
  'RClosedArrow',
  'Slash'
]

/** A line ending MuPDF knows, or None (the renderer's value is untrusted input). */
function lineEnding(name: string): Mupdf.PDFAnnotationLineEndingStyle {
  return LINE_ENDINGS.find((e) => e === name) ?? 'None'
}
