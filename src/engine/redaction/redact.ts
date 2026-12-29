import type * as Mupdf from 'mupdf'
import type { MarkInfo } from '../../shared/engine-types'
import type { ApplyOptions } from '../../shared/redaction/redaction'
import { mupdfModule } from '../annotations/annotations'
import { appendToPage } from '../content/content-objects'
import { invertMatrix, transformPoint, type Matrix } from '../content/gstate'
import { addResource } from '../content/page-content'
import { loadFont } from '../content/fonts'

/**
 * Redaction (M10, rule 4): marks are standard Redact annotations; applying
 * removes what lies under them for real (MuPDF's applyRedactions: text,
 * image pixels or whole images, vector art), then removes the annotations
 * and form fields a mark covers (MuPDF keeps those, S47), and draws PaperTidy's
 * own fill and label over each mark.
 */

export type Box = [number, number, number, number]

/** A mark: its annotation and the boxes it covers (page space, y down). */
export interface Mark {
  readonly id: number
  readonly boxes: Box[]
}

const bboxOf = (q: readonly number[]): Box => {
  const xs = [q[0] ?? 0, q[2] ?? 0, q[4] ?? 0, q[6] ?? 0]
  const ys = [q[1] ?? 0, q[3] ?? 0, q[5] ?? 0, q[7] ?? 0]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

export const intersects = (a: Box, b: Box): boolean =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]

const inside = (x: number, y: number, b: Box): boolean => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]

/** A new mark: text quads (one per line, page space) or an area. Returns the annotation's object number. */
export function addMark(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  mark: { readonly quads?: readonly (readonly number[])[]; readonly rect?: readonly number[] }
): number {
  const page = doc.loadPage(pageIndex)
  const a = page.createAnnotation('Redact')
  if (mark.quads && mark.quads.length > 0) {
    a.setQuadPoints(mark.quads.map((q) => [...q] as unknown as Mupdf.Quad))
  } else if (mark.rect) {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = mark.rect
    a.setRect([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)])
  }
  a.update()
  return a.getObject().asIndirect()
}

/** The page's marks, as boxes. */
export function pageMarks(page: Mupdf.PDFPage): Mark[] {
  const out: Mark[] = []
  for (const a of page.getAnnotations()) {
    if (a.getType() !== 'Redact') continue
    const quads = a.hasQuadPoints() ? a.getQuadPoints() : []
    const boxes = quads.length > 0 ? quads.map((q) => bboxOf(q)) : [bboxOf(rectQuad(a.getBounds()))]
    out.push({ id: a.getObject().asIndirect(), boxes })
  }
  return out
}

const rectQuad = (r: Mupdf.Rect): number[] => [r[0], r[1], r[2], r[1], r[0], r[3], r[2], r[3]]

/** The text under each mark (characters whose centre is inside one of its boxes), lines joined by spaces. */
export function textUnderMarks(page: Mupdf.PDFPage, marks: readonly Mark[]): string[] {
  const texts = marks.map(() => '')
  let line = 0
  const lastMark: number[] = marks.map(() => -1)
  page.toStructuredText('clip=no').walk({
    onChar(c, _origin, _font, _size, quad) {
      const b = bboxOf(quad)
      const cx = (b[0] + b[2]) / 2
      const cy = (b[1] + b[3]) / 2
      marks.forEach((m, i) => {
        if (!m.boxes.some((box) => inside(cx, cy, box))) return
        // A space where the mark continues on another line.
        const sep = lastMark[i] !== -1 && lastMark[i] !== line ? ' ' : ''
        lastMark[i] = line
        texts[i] = `${texts[i] ?? ''}${sep}${c}`
      })
    },
    endLine() {
      line++
    }
  })
  return texts
}

/** Page space → PDF user space for this page. */
function toUserBox(page: Mupdf.PDFPage, b: Box): Box {
  const inv = invertMatrix(page.getTransform())
  const p = [transformPoint(inv, b[0], b[1]), transformPoint(inv, b[2], b[3])]
  return [
    Math.min(p[0]?.[0] ?? 0, p[1]?.[0] ?? 0),
    Math.min(p[0]?.[1] ?? 0, p[1]?.[1] ?? 0),
    Math.max(p[0]?.[0] ?? 0, p[1]?.[0] ?? 0),
    Math.max(p[0]?.[1] ?? 0, p[1]?.[1] ?? 0)
  ]
}

/** An annotation's /Rect in page space. */
function annotBox(page: Mupdf.PDFPage, obj: Mupdf.PDFObject): Box | null {
  const r = obj.get('Rect')
  if (!r.isArray() || r.length !== 4) return null
  const v = [0, 1, 2, 3].map((i) => r.get(i).asNumber())
  const m = page.getTransform() as unknown as Matrix
  const a = transformPoint(m, v[0] ?? 0, v[1] ?? 0)
  const b = transformPoint(m, v[2] ?? 0, v[3] ?? 0)
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]
}

const str = (o: Mupdf.PDFObject): string | null => (o.isString() ? o.asString() : null)

/** Removes a widget's field from the form once it has no widget left. */
function removeFieldOf(doc: Mupdf.PDFDocument, widget: Mupdf.PDFObject): void {
  const form = doc.getTrailer().get('Root', 'AcroForm')
  const drop = (arr: Mupdf.PDFObject, obj: Mupdf.PDFObject): void => {
    if (!arr.isArray()) return
    for (let i = arr.length - 1; i >= 0; i--) if (arr.get(i).asIndirect() === obj.asIndirect()) arr.delete(i)
  }
  let node = widget
  for (let depth = 0; depth < 32; depth++) {
    const parent = node.get('Parent')
    if (parent.isDictionary()) {
      drop(parent.get('Kids'), node)
      const kids = parent.get('Kids')
      if (kids.isArray() && kids.length > 0) return
      node = parent
      continue
    }
    if (form.isDictionary()) drop(form.get('Fields'), node)
    return
  }
}

/**
 * Removes the annotations (and form fields) that a box covers, except
 * redaction marks. Returns how many, and their text (contents, values) so
 * the report can check it is gone.
 */
export function removeAnnotationsUnder(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  boxes: readonly Box[]
): { removed: number; texts: string[] } {
  const page = doc.loadPage(pageIndex)
  const annots = doc.findPage(pageIndex).get('Annots')
  const texts: string[] = []
  if (!annots.isArray() || boxes.length === 0) return { removed: 0, texts }
  const gone = new Set<number>()
  annots.forEach((a) => {
    const type = a.get('Subtype').isName() ? a.get('Subtype').asName() : ''
    if (type === 'Redact' || type === 'Popup') return
    const b = annotBox(page, a)
    if (!b || !boxes.some((box) => intersects(box, b))) return
    if (a.isIndirect()) gone.add(a.asIndirect())
    const popup = a.get('Popup')
    if (popup.isIndirect()) gone.add(popup.asIndirect())
    for (const k of ['Contents', 'T', 'TU']) {
      const s = str(a.get(k))
      if (s) texts.push(s)
    }
    if (type === 'Widget') {
      const v = a.getInheritable('V')
      const s = str(v)
      if (s) texts.push(s)
      removeFieldOf(doc, a)
    }
  })
  let removed = 0
  for (let i = annots.length - 1; i >= 0; i--) {
    const a = annots.get(i)
    if (a.isIndirect() && gone.has(a.asIndirect())) {
      const type = a.get('Subtype').isName() ? a.get('Subtype').asName() : ''
      if (type !== 'Popup') removed++
      annots.delete(i)
    }
  }
  return { removed, texts }
}

const fmt = (v: number): string => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1000) / 1000))

/** Draws each mark's fill, and the label in its largest box (over the content, as an artifact). */
export function drawFills(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  marks: readonly Mark[],
  opts: ApplyOptions
): void {
  if (marks.length === 0) return
  const page = doc.loadPage(pageIndex)
  const [r, g, b] = opts.fill
  const ops: string[] = ['/Artifact BMC q', `${fmt(r)} ${fmt(g)} ${fmt(b)} rg`]
  for (const m of marks)
    for (const box of m.boxes) {
      const u = toUserBox(page, box)
      ops.push(`${fmt(u[0])} ${fmt(u[1])} ${fmt(u[2] - u[0])} ${fmt(u[3] - u[1])} re f`)
    }
  const label = opts.label?.trim()
  if (label) {
    const font = loadFont({ kind: 'standard', name: 'Helvetica-Bold' })
    const name = addResource(
      doc,
      pageIndex,
      'Font',
      'PaperTidyR',
      doc.addSimpleFont(new (mupdfModule().Font)('Helvetica-Bold'), 'Latin')
    )
    // Light text on a dark fill, dark on a light one.
    const dark = 0.299 * r + 0.587 * g + 0.114 * b < 0.5
    ops.push(dark ? '1 g' : '0 g')
    const w1 = Math.max(1, font.width(label, 1))
    for (const m of marks) {
      const largest = m.boxes.reduce<Box | null>(
        (best, x) =>
          !best || (x[2] - x[0]) * (x[3] - x[1]) > (best[2] - best[0]) * (best[3] - best[1]) ? x : best,
        null
      )
      if (!largest) continue
      const u = toUserBox(page, largest)
      const w = u[2] - u[0]
      const h = u[3] - u[1]
      const size = Math.min(h * 0.7, (w * 0.92) / w1, 24)
      if (size < 3) continue
      const x = u[0] + (w - w1 * size) / 2
      const y = u[1] + (h - size * 0.72) / 2
      ops.push(`BT /${name} ${fmt(size)} Tf ${fmt(x)} ${fmt(y)} Td ${font.encode(label)} Tj ET`)
    }
  }
  ops.push('Q EMC')
  appendToPage(doc, pageIndex, `${ops.join('\n')}\n`)
}

/**
 * Runs a redaction that should remove only page content (X1's text
 * replacement, Sanitize's hidden text): MuPDF also deletes the links under
 * the marks, so each one it removed goes back into /Annots. Apply
 * Redactions itself means to remove them, and doesn't use this.
 */
export function keepingLinks(doc: Mupdf.PDFDocument, pageIndex: number, redact: () => void): void {
  const links: Mupdf.PDFObject[] = []
  const before = doc.findPage(pageIndex).get('Annots')
  if (before.isArray())
    before.forEach((a) => {
      const sub = a.get('Subtype')
      if (a.isIndirect() && sub.isName() && sub.asName() === 'Link') links.push(a)
    })
  redact()
  if (links.length === 0) return
  const pageObj = doc.findPage(pageIndex)
  if (!pageObj.get('Annots').isArray()) pageObj.put('Annots', doc.newArray())
  const annots = pageObj.get('Annots')
  const present = new Set<number>()
  annots.forEach((a) => {
    if (a.isIndirect()) present.add(a.asIndirect())
  })
  for (const l of links) if (!present.has(l.asIndirect())) annots.push(l)
}

/** How many link annotations a box covers. */
function linksUnder(doc: Mupdf.PDFDocument, pageIndex: number, boxes: readonly Box[]): number {
  const page = doc.loadPage(pageIndex)
  const annots = doc.findPage(pageIndex).get('Annots')
  let n = 0
  if (annots.isArray())
    annots.forEach((a) => {
      if (!a.get('Subtype').isName() || a.get('Subtype').asName() !== 'Link') return
      const b = annotBox(page, a)
      if (b && boxes.some((box) => intersects(box, b))) n++
    })
  return n
}

/** What applying all marks did. */
export interface ApplyResult {
  readonly marks: number
  readonly pages: number
  readonly annotationsRemoved: number
  /** The text under the marks, and in the annotations and fields they removed. */
  readonly texts: readonly string[]
}

/**
 * Applies every mark in the document: removes the content under them
 * (rule 4), the annotations and fields they cover, and draws the fills.
 * The document should then be saved as a full rewrite with garbage
 * collection (old revisions would keep the content).
 */
export function applyAllMarks(doc: Mupdf.PDFDocument, opts: ApplyOptions): ApplyResult {
  const M = mupdfModule()
  let marks = 0
  let pages = 0
  let annotationsRemoved = 0
  const texts: string[] = []
  const count = doc.countPages()
  for (let i = 0; i < count; i++) {
    const page = doc.loadPage(i)
    const found = pageMarks(page)
    if (found.length === 0) continue
    texts.push(...textUnderMarks(page, found))
    const boxes = found.flatMap((m) => m.boxes)
    // MuPDF removes the links under a mark itself: count them first.
    annotationsRemoved += linksUnder(doc, i, boxes)
    page.applyRedactions(
      false,
      opts.images === 'whole' ? M.PDFPage.REDACT_IMAGE_REMOVE : M.PDFPage.REDACT_IMAGE_PIXELS,
      opts.lineArt === 'touched'
        ? M.PDFPage.REDACT_LINE_ART_REMOVE_IF_TOUCHED
        : M.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED,
      M.PDFPage.REDACT_TEXT_REMOVE
    )
    const removed = removeAnnotationsUnder(doc, i, boxes)
    annotationsRemoved += removed.removed
    texts.push(...removed.texts)
    drawFills(doc, i, found, opts)
    marks += found.length
    pages++
  }
  return { marks, pages, annotationsRemoved, texts }
}

/** Whether a page's /Annots has a Redact annotation (without loading the page). */
function hasMarks(doc: Mupdf.PDFDocument, pageIndex: number): boolean {
  const annots = doc.findPage(pageIndex).get('Annots')
  let found = false
  if (annots.isArray())
    annots.forEach((a) => {
      if (a.isDictionary() && a.get('Subtype').isName() && a.get('Subtype').asName() === 'Redact')
        found = true
    })
  return found
}

/** Every mark in the document, with the text under it, for the Redact panel. */
export function listMarks(doc: Mupdf.PDFDocument): MarkInfo[] {
  const out: MarkInfo[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    if (!hasMarks(doc, i)) continue
    const page = doc.loadPage(i)
    const marks = pageMarks(page)
    const texts = textUnderMarks(page, marks)
    const [px0, py0, px1, py1] = page.getBounds()
    marks.forEach((m, k) => {
      const b = m.boxes[0]
      const wholePage =
        m.boxes.length === 1 &&
        b !== undefined &&
        b[0] <= px0 + 1 &&
        b[1] <= py0 + 1 &&
        b[2] >= px1 - 1 &&
        b[3] >= py1 - 1
      out.push({
        page: i,
        id: m.id,
        boxes: m.boxes,
        text: (texts[k] ?? '').replace(/\s+/g, ' ').trim(),
        wholePage
      })
    })
  }
  return out
}

/** How many marks the document has (Redact annotations), on all pages. */
export function countMarks(doc: Mupdf.PDFDocument): number {
  let n = 0
  for (let i = 0; i < doc.countPages(); i++) {
    const annots = doc.findPage(i).get('Annots')
    if (annots.isArray())
      annots.forEach((a) => {
        if (a.isDictionary() && a.get('Subtype').isName() && a.get('Subtype').asName() === 'Redact') n++
      })
  }
  return n
}
