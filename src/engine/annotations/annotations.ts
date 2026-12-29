import type * as Mupdf from 'mupdf'
import type { AnnotColor, AnnotInfo, AnnotProps, AnnotSpec } from '@shared/engine-types'
import type { MupdfModule } from '../engine'

/** Types PaperTidy can create and edit (M4). Others display and can be deleted, but not edited. */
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
    // A signature's look is its picture: it can be moved, resized, turned and deleted, not restyled.
    editable: EDITABLE_TYPES.has(type) && !locked && id > 0 && !isFolioSignature(obj),
    deletable: !locked && id > 0,
    movable: canMove(a) && id > 0,
    resizable: canResize(a) && id > 0,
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
    ...(() => {
      const it = safe(() => a.getIntent(), null)
      return it ? { intent: it } : {}
    })(),
    ...(isFolioSignature(obj)
      ? {
          signature: {
            kind:
              obj.get('FolioSig', 'Kind').toString() === '/initials'
                ? ('initials' as const)
                : ('signature' as const),
            rotation: safe(() => obj.get('FolioSig', 'Rot').asNumber(), 0),
            aspect: safe(() => {
              const bb = obj.get('AP', 'N', 'BBox')
              return (
                (bb.get(2).asNumber() - bb.get(0).asNumber()) / (bb.get(3).asNumber() - bb.get(1).asNumber())
              )
            }, 1)
          }
        }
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

/** One of PaperTidy's signature stamps (M7, engine/annotations/signatures.ts). */
export function isFolioSignature(obj: Mupdf.PDFObject): boolean {
  return obj.get('FolioSig').isDictionary()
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
export function uniqueName(): string {
  nameSeq = (nameSeq + 1) % 1e6
  return `papertidy-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}-${nameSeq}`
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
    case 'Stamp':
      a.setRect([...spec.rect])
      if (spec.image) {
        if (!mupdfRef) throw new Error('MuPDF not initialised for image stamps')
        if (spec.image.byteLength > 20 * 1024 * 1024) throw new Error('Stamp image too large')
        a.setStampImage(new mupdfRef.Image(spec.image))
      } else {
        a.setIcon(STAMP_NAMES.includes(spec.icon ?? '') ? (spec.icon ?? 'Approved') : 'Approved')
      }
      break
    case 'FreeText':
      a.setRect([...spec.rect])
      a.setDefaultAppearance(freeTextFont(spec.font), Math.min(144, Math.max(4, spec.size)), [
        ...spec.color
      ] as Mupdf.AnnotColor)
      // For free text /C is the background (S11).
      a.setColor([...spec.background] as Mupdf.AnnotColor)
      a.setBorderWidth(Math.max(0, spec.borderWidth))
      if (spec.intent === 'FreeTextTypeWriter') {
        a.setIntent('FreeTextTypeWriter')
        fitTypewriter(a)
      }
      break
    case 'Text': {
      // The icon with its pop-up to the right (or left, where it fits on the page).
      const [x, y] = spec.at
      a.setRect([x, y, x + NOTE_SIZE, y + NOTE_SIZE])
      a.setIcon(noteIcon(spec.icon))
      const pb = page.getBounds()
      const left = x + NOTE_SIZE + POPUP_W <= pb[2] ? x + NOTE_SIZE : Math.max(0, x - POPUP_W)
      a.setPopup([left, y, left + POPUP_W, y + POPUP_H])
      break
    }
    case 'Ink':
      a.setInkList(spec.ink.map((s) => s.map((p) => [p[0], p[1]] as Mupdf.Point)))
      a.setBorderWidth(spec.borderWidth)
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

/** Text markup belongs to its text: it can't be moved or resized (as in Acrobat). */
const MARKUP: ReadonlySet<string> = new Set(['Highlight', 'Underline', 'StrikeOut', 'Squiggly'])
/** Types that resize by dragging handles (notes are a fixed icon; lines use their end points). */
const RESIZABLE: ReadonlySet<string> = new Set([
  'Square',
  'Circle',
  'FreeText',
  'Stamp',
  'Ink',
  'PolyLine',
  'Polygon'
])

export function canMove(a: Mupdf.PDFAnnotation): boolean {
  return !isLocked(a) && EDITABLE_TYPES.has(a.getType()) && !MARKUP.has(a.getType())
}

export function canResize(a: Mupdf.PDFAnnotation): boolean {
  return !isLocked(a) && RESIZABLE.has(a.getType())
}

/** A PDF date string for "now" (/M), written directly so the appearance stays as it is. */
export function pdfNow(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

/** Adds (ux, uy) to every x, y pair of a flat number array (Rect, QuadPoints, Vertices, L, CL). */
function shiftPairs(
  doc: Mupdf.PDFDocument,
  arr: Mupdf.PDFObject,
  ux: number,
  uy: number
): Mupdf.PDFObject | null {
  if (!arr.isArray()) return null
  const out = doc.newArray()
  for (let i = 0; i < arr.length; i++) {
    const v = arr.get(i)
    out.push(v.isNumber() ? v.asNumber() + (i % 2 === 0 ? ux : uy) : 0)
  }
  return out
}

/** Page-space point to PDF user space (the inverse of getTransform). */
export function toUser(m: Mupdf.Matrix, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = m
  const det = a * d - b * c || 1
  return [((x - e) * d - (y - f) * c) / det, ((y - f) * a - (x - e) * b) / det]
}

/**
 * Moves annotations by a page-space offset. The geometry is edited directly
 * in PDF user space, without regenerating the appearance, so annotations
 * made elsewhere keep their own look (spike S12). Replies and pop-ups move
 * with their annotation.
 */
export function moveAnnotations(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[],
  dx: number,
  dy: number
): void {
  const page = doc.loadPage(pageIndex)
  const m = page.getTransform()
  const o = toUser(m, 0, 0)
  const t = toUser(m, dx, dy)
  const ux = t[0] - o[0]
  const uy = t[1] - o[1]
  const moving = new Set(ids)
  for (const annot of page.getAnnotations()) {
    const irt = annot.getObject().get('IRT')
    if (irt.isIndirect() && moving.has(irt.asIndirect())) moving.add(idOf(annot))
  }
  const now = doc.newString(pdfNow())
  for (const annot of page.getAnnotations()) {
    if (!moving.has(idOf(annot))) continue
    shiftAnnotationObject(doc, annot.getObject(), ux, uy)
    annot.getObject().put('M', now)
  }
}

/**
 * Moves one annotation dictionary's geometry by a PDF user-space offset
 * (its own appearance moves with its /Rect): /Rect, /QuadPoints,
 * /Vertices, /L, /CL, /InkList and its pop-up's /Rect.
 */
export function shiftAnnotationObject(
  doc: Mupdf.PDFDocument,
  obj: Mupdf.PDFObject,
  ux: number,
  uy: number
): void {
  for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL']) {
    const moved = shiftPairs(doc, obj.get(key), ux, uy)
    if (moved) obj.put(key, moved)
  }
  const ink = obj.get('InkList')
  if (ink.isArray()) {
    const strokes = doc.newArray()
    for (let i = 0; i < ink.length; i++) strokes.push(shiftPairs(doc, ink.get(i), ux, uy) ?? doc.newArray())
    obj.put('InkList', strokes)
  }
  const popup = obj.get('Popup')
  if (popup.isDictionary()) {
    const r = shiftPairs(doc, popup.get('Rect'), ux, uy)
    if (r) popup.put('Rect', r)
  }
}

/** Resizes one annotation to `rect` (page space). Its appearance is rebuilt, except a stamp's, which scales. */
export function resizeAnnotation(doc: Mupdf.PDFDocument, pageIndex: number, id: number, rect: Rect4): void {
  const page = doc.loadPage(pageIndex)
  const annot = page.getAnnotations().find((x) => idOf(x) === id)
  if (!annot) return
  const from = annot.getBounds()
  const map = (p: Mupdf.Point): Mupdf.Point => {
    const fw = from[2] - from[0] || 1
    const fh = from[3] - from[1] || 1
    return [
      rect[0] + ((p[0] - from[0]) * (rect[2] - rect[0])) / fw,
      rect[1] + ((p[1] - from[1]) * (rect[3] - rect[1])) / fh
    ]
  }
  switch (annot.getType()) {
    case 'Stamp': {
      // The appearance is mapped onto /Rect, so the stamp (image or text) scales with it.
      const m = page.getTransform()
      const p0 = toUser(m, rect[0], rect[1])
      const p1 = toUser(m, rect[2], rect[3])
      annot
        .getObject()
        .put('Rect', [
          Math.min(p0[0], p1[0]),
          Math.min(p0[1], p1[1]),
          Math.max(p0[0], p1[0]),
          Math.max(p0[1], p1[1])
        ])
      annot.getObject().put('M', doc.newString(pdfNow()))
      return
    }
    case 'Ink':
      annot.setInkList(annot.getInkList().map((s) => s.map(map)))
      break
    case 'PolyLine':
    case 'Polygon':
      annot.setVertices(annot.getVertices().map(map))
      break
    default:
      annot.setRect([rect[0], rect[1], rect[2], rect[3]])
  }
  annot.setModificationDate(new Date())
  annot.update()
}

export function setLineEnds(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  line: readonly [Pt, Pt]
): void {
  const annot = doc
    .loadPage(pageIndex)
    .getAnnotations()
    .find((x) => idOf(x) === id)
  if (!annot) return
  annot.setLine([line[0][0], line[0][1]], [line[1][0], line[1][1]])
  annot.setModificationDate(new Date())
  annot.update()
}

/** M21: a polyline's or polygon's vertices (its style stays; MuPDF redraws it). */
export function setVertices(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  vertices: readonly Pt[]
): void {
  const annot = doc
    .loadPage(pageIndex)
    .getAnnotations()
    .find((x) => idOf(x) === id)
  if (!annot) return
  annot.setVertices(vertices.map((v) => [v[0], v[1]]))
  annot.setModificationDate(new Date())
  annot.update()
}

type Rect4 = readonly [number, number, number, number]
type Pt = readonly [number, number]

/** The eraser's result: new strokes per ink annotation; one with no strokes left is deleted. */
export function eraseInk(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  edits: readonly { readonly id: number; readonly ink: readonly (readonly Pt[])[] }[]
): void {
  const page = doc.loadPage(pageIndex)
  const emptied: number[] = []
  for (const e of edits) {
    const annot = page.getAnnotations().find((x) => idOf(x) === e.id)
    if (!annot) continue
    const strokes = e.ink.filter((s) => s.length >= 2)
    if (strokes.length === 0) {
      emptied.push(e.id)
      continue
    }
    annot.setInkList(strokes.map((s) => s.map((p) => [p[0], p[1]] as Mupdf.Point)))
    annot.setModificationDate(new Date())
    annot.update()
  }
  if (emptied.length > 0) deleteWithReplies(doc, pageIndex, emptied)
}

// MuPDF draws (and sizes) note icons at 16 pt.
const NOTE_SIZE = 16
const POPUP_W = 200
const POPUP_H = 120
const NOTE_ICONS = ['Comment', 'Note', 'Help', 'Insert', 'Key', 'NewParagraph', 'Paragraph']

function noteIcon(name: string): string {
  return NOTE_ICONS.includes(name) ? name : 'Comment'
}

/**
 * A reply in an annotation's thread: a note with the parent's rect and icon
 * (so other viewers draw one icon), /IRT to the parent and /RT /R (S14).
 */
export function addReply(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  parentId: number,
  contents: string,
  author: string
): number {
  const page = doc.loadPage(pageIndex)
  const parent = page.getAnnotations().find((x) => idOf(x) === parentId)
  if (!parent) return -1
  const r = page.createAnnotation('Text')
  r.setRect(parent.getBounds())
  r.setIcon(safe(() => (parent.hasIcon() ? parent.getIcon() : 'Comment'), 'Comment'))
  const now = new Date()
  r.setAuthor(author)
  r.setCreationDate(now)
  r.setModificationDate(now)
  r.setContents(contents)
  r.getObject().put('NM', doc.newString(uniqueName()))
  r.getObject().put('IRT', parent.getObject())
  // A JS string becomes a PDF name here: /RT /R (D-003 quirk, wanted this time).
  r.getObject().put('RT', 'R')
  r.update()
  // update() resizes the icon to MuPDF's 16 pt; put the parent's rect back (the appearance scales to it).
  const pr = parent.getObject().get('Rect')
  if (pr.isArray()) r.getObject().put('Rect', pr)
  return idOf(r)
}

/**
 * Changes an annotation's text. A free-text box is redrawn (its text is its
 * look); anything else keeps its appearance, so /Contents is written
 * directly (MuPDF's setter would mark the appearance stale, see S12).
 */
export function setContents(doc: Mupdf.PDFDocument, pageIndex: number, id: number, contents: string): void {
  const annot = doc
    .loadPage(pageIndex)
    .getAnnotations()
    .find((x) => idOf(x) === id)
  if (!annot) return
  if (annot.getType() === 'FreeText') {
    annot.setContents(contents)
    fitTypewriter(annot)
    annot.setModificationDate(new Date())
    annot.update()
    return
  }
  annot.getObject().put('Contents', doc.newString(contents))
  annot.getObject().put('M', doc.newString(pdfNow()))
}

/** The PDF base-14 fonts MuPDF draws free text in (Helvetica, Times, Courier). */
const FREE_TEXT_FONTS = ['Helv', 'TiRo', 'Cour']

const BASE14: Record<string, string> = { Helv: 'Helvetica', TiRo: 'Times-Roman', Cour: 'Courier' }
const fonts = new Map<string, Mupdf.Font>()

/**
 * The box typewriter text needs, in points. MuPDF lays free text out from the
 * box's top-left with no inset: first baseline 0.8 × size down, then 1.2 ×
 * size per line, clipped to the box (M7). A little slack on the right keeps
 * it from wrapping.
 */
export function typewriterBox(text: string, font: string, size: number): [number, number] {
  if (!mupdfRef) throw new Error('MuPDF not initialised')
  const name = BASE14[freeTextFont(font)] ?? 'Helvetica'
  let f = fonts.get(name)
  if (!f) {
    f = new mupdfRef.Font(name)
    fonts.set(name, f)
  }
  const face = f
  const lines = text.split('\n')
  let em = 0
  for (const line of lines) {
    let w = 0
    // By code point: the font maps each one to a glyph.
    for (const c of line) w += face.advanceGlyph(face.encodeCharacter(c))
    em = Math.max(em, w)
  }
  return [Math.max(size * 0.6, em * size + size * 0.25), lines.length * size * 1.2 + size * 0.2]
}

/** A typewriter box is resized to its text, keeping its top-left. Other free text is left alone. */
function fitTypewriter(a: Mupdf.PDFAnnotation): void {
  if (safe(() => a.getIntent(), null) !== 'FreeTextTypeWriter') return
  const da = safe(() => a.getDefaultAppearance(), { font: 'Helv', size: 12, color: [0] as Mupdf.AnnotColor })
  const [x0, y0] = a.getRect()
  const [w, h] = typewriterBox(
    safe(() => a.getContents(), ''),
    da.font,
    da.size
  )
  a.setRect([x0, y0, x0 + w, y0 + h])
}

function freeTextFont(name: string): string {
  return FREE_TEXT_FONTS.includes(name) ? name : 'Helv'
}

/** The standard stamps every PDF viewer knows (ISO 32000 table 181); all render (S15). */
export const STAMP_NAMES: readonly string[] = [
  'Approved',
  'AsIs',
  'Confidential',
  'Departmental',
  'Draft',
  'Experimental',
  'Expired',
  'Final',
  'ForComment',
  'ForPublicRelease',
  'NotApproved',
  'NotForPublicRelease',
  'Sold',
  'TopSecret'
]

/** Image stamps need the MuPDF module (Image); the engine hands it over at start. */
let mupdfRef: MupdfModule | null = null

export function provideMupdf(mupdf: MupdfModule): void {
  mupdfRef = mupdf
}

/** The MuPDF module, for code that needs its classes (images, other documents). */
export function mupdfModule(): MupdfModule {
  if (!mupdfRef) throw new Error('MuPDF not initialised')
  return mupdfRef
}

/** What the Edit menu says for a property change. */
export function propsLabel(p: AnnotProps): string {
  const keys = Object.keys(p).filter((k) => p[k as keyof AnnotProps] !== undefined)
  if (keys.length !== 1) return 'Change Properties'
  const names: Record<string, string> = {
    color: 'Change Colour',
    interiorColor: 'Change Fill',
    opacity: 'Change Opacity',
    borderWidth: 'Change Line Width',
    borderStyle: 'Change Line Style',
    lineEndings: 'Change Line Ends',
    font: 'Change Font',
    author: 'Change Author'
  }
  return names[keys[0] ?? ''] ?? 'Change Properties'
}

const unit = (c: AnnotColor): Mupdf.AnnotColor =>
  c.map((v) => Math.min(1, Math.max(0, v))).slice(0, 4) as unknown as Mupdf.AnnotColor

/**
 * Applies property changes. The appearance is rebuilt (rule 2: it must
 * match), except for an author-only change, which keeps it (S12).
 */
export function setProps(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[],
  p: AnnotProps
): void {
  const want = new Set(ids)
  const annots = doc
    .loadPage(pageIndex)
    .getAnnotations()
    .filter((a) => want.has(idOf(a)))
  const onlyAuthor = Object.keys(p).every((k) => k === 'author' || p[k as keyof AnnotProps] === undefined)
  for (const a of annots) {
    if (p.author !== undefined) {
      a.getObject().put('T', doc.newString(p.author.slice(0, 100)))
      if (onlyAuthor) {
        a.getObject().put('M', doc.newString(pdfNow()))
        continue
      }
    }
    if (p.color) a.setColor(unit(p.color))
    if (p.interiorColor && safe(() => a.hasInteriorColor(), false)) a.setInteriorColor(unit(p.interiorColor))
    if (p.opacity !== undefined) a.setOpacity(Math.min(1, Math.max(0.05, p.opacity)))
    if (safe(() => a.hasBorder(), false)) {
      if (p.borderWidth !== undefined) a.setBorderWidth(Math.min(72, Math.max(0, p.borderWidth)))
      if (p.borderStyle) {
        a.setBorderStyle(p.borderStyle)
        if (p.borderStyle === 'Dashed') a.setBorderDashPattern([3, 2])
        else a.clearBorderDash()
      }
    }
    if (p.lineEndings && safe(() => a.hasLineEndingStyles(), false))
      a.setLineEndingStyles(lineEnding(p.lineEndings.start), lineEnding(p.lineEndings.end))
    if (p.font && a.getType() === 'FreeText') {
      const da = safe(() => a.getDefaultAppearance(), {
        font: 'Helv',
        size: 12,
        color: [0] as Mupdf.AnnotColor
      })
      a.setDefaultAppearance(
        freeTextFont(p.font.name ?? da.font),
        Math.min(144, Math.max(4, p.font.size ?? da.size)),
        p.font.color ? unit(p.font.color) : da.color
      )
      fitTypewriter(a)
    }
    a.setModificationDate(new Date())
    a.update()
  }
}
