import type * as Mupdf from 'mupdf'
import { annotsById, mupdfModule, pdfNow, shiftAnnotationObject, toUser, uniqueName } from './annotations'

/**
 * Copying and pasting annotations (M21, D-044, spike S85). A copy is a
 * small PDF: one page holding grafted copies of the annotations, their
 * appearances included, so image stamps, signatures and ink come back
 * exactly, in any document, in any worker. The page records the source
 * page's transform (/FolioTransform), so a paste can put them where they
 * were.
 */

/** Left out of a copy: its page, pop-up, thread, structure entry and layer; the name is made anew. */
const DROP = new Set(['P', 'Popup', 'IRT', 'Parent', 'StructParent', 'OC', 'NM'])
/** Not copied: form fields, links and pop-ups belong to their page or their parent. */
const SKIP_TYPES = new Set(['Widget', 'Link', 'Popup'])

type Pt = readonly [number, number]
type Box = readonly [number, number, number, number]

const apply = (m: readonly number[], x: number, y: number): [number, number] => [
  (m[0] ?? 1) * x + (m[2] ?? 0) * y + (m[4] ?? 0),
  (m[1] ?? 0) * x + (m[3] ?? 1) * y + (m[5] ?? 0)
]

/** A /Rect's box in page space under transform `m`. */
function pageBox(rect: Mupdf.PDFObject, m: readonly number[]): Box | null {
  if (!rect.isArray() || rect.length < 4) return null
  const n = [0, 1, 2, 3].map((i) => rect.get(i).asNumber())
  const pts = [
    apply(m, n[0] ?? 0, n[1] ?? 0),
    apply(m, n[2] ?? 0, n[3] ?? 0),
    apply(m, n[0] ?? 0, n[3] ?? 0),
    apply(m, n[2] ?? 0, n[1] ?? 0)
  ]
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

const union = (boxes: readonly Box[]): Box | null =>
  boxes.length === 0
    ? null
    : [
        Math.min(...boxes.map((b) => b[0])),
        Math.min(...boxes.map((b) => b[1])),
        Math.max(...boxes.map((b) => b[2])),
        Math.max(...boxes.map((b) => b[3]))
      ]

export interface CopiedAnnotations {
  /** The copy: a one-page PDF. */
  readonly bytes: Uint8Array
  readonly count: number
  /** Where they were on their page (page space): their joint bounds. */
  readonly bounds: Box
}

/** Copies annotations of one page (form fields, links and pop-ups are left out). Null when none qualify. */
export function copyAnnotations(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[]
): CopiedAnnotations | null {
  const M = mupdfModule()
  const annots = annotsById(doc, pageIndex, ids).filter((a) => !SKIP_TYPES.has(a.getType()))
  if (annots.length === 0) return null
  const page = doc.loadPage(pageIndex)
  const m = [...page.getTransform()]
  const scratch = new M.PDFDocument()
  try {
    const pageObj = scratch.addPage([0, 0, 612, 792], 0, scratch.newDictionary(), '')
    scratch.insertPage(-1, pageObj)
    const target = scratch.findPage(0)
    const list = scratch.newArray()
    const map = scratch.newGraftMap()
    const boxes: Box[] = []
    for (const a of annots) {
      const src = a.getObject()
      const copy = scratch.newDictionary()
      src.forEach((value, key) => {
        if (!DROP.has(String(key))) copy.put(key, map.graftObject(value))
      })
      list.push(scratch.addObject(copy))
      const b = pageBox(src.get('Rect'), m)
      if (b) boxes.push(b)
    }
    target.put('Annots', list)
    const t = scratch.newArray()
    for (const v of m) t.push(v)
    target.put('FolioTransform', t)
    const bounds = union(boxes) ?? [0, 0, 0, 0]
    const bytes = scratch.saveToBuffer('').asUint8Array().slice()
    return { bytes, count: annots.length, bounds }
  } finally {
    scratch.destroy()
  }
}

/**
 * Pastes a copy onto a page: each annotation gets a new name and this
 * page, and the group is placed with its bounds' top-left at `at` (page
 * space), or where it was on its own page when `at` is null; kept on the
 * page. Returns the new annotations' ids.
 */
export function pasteAnnotations(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  bytes: Uint8Array,
  at: Pt | null
): number[] {
  const M = mupdfModule()
  const source = M.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!source) throw new Error('Not a PaperTidy annotation copy')
  try {
    const sourcePage = source.findPage(0)
    const items = sourcePage.get('Annots')
    const tm = sourcePage.get('FolioTransform')
    if (!items.isArray() || items.length === 0 || !tm.isArray()) return []
    const sourceM = [0, 1, 2, 3, 4, 5].map((i) => tm.get(i).asNumber())

    const page = doc.loadPage(pageIndex)
    const pageObj = page.getObject()
    const m = [...page.getTransform()]
    let annots = pageObj.get('Annots')
    if (!annots.isArray()) {
      annots = doc.newArray()
      pageObj.put('Annots', annots)
    }
    const map = doc.newGraftMap()
    const now = doc.newString(pdfNow())
    const ids: number[] = []
    const wasAt: Box[] = []
    const landsAt: Box[] = []
    for (let i = 0; i < items.length; i++) {
      const item = items.get(i)
      const b = pageBox(item.get('Rect'), sourceM)
      if (b) wasAt.push(b)
      const copy = map.graftObject(item)
      copy.put('P', pageObj)
      copy.put('NM', doc.newString(uniqueName()))
      copy.put('M', now)
      annots.push(copy)
      ids.push(copy.asIndirect())
      const l = pageBox(copy.get('Rect'), m)
      if (l) landsAt.push(l)
    }
    // Where they'd land as they are, where they should, kept on the page.
    const was = union(wasAt)
    const lands = union(landsAt)
    if (was && lands) {
      const [, , pw, ph] = page.getBounds()
      const w = lands[2] - lands[0]
      const h = lands[3] - lands[1]
      const want: Pt = at ?? [was[0], was[1]]
      const x = Math.max(0, Math.min(want[0], pw - w))
      const y = Math.max(0, Math.min(want[1], ph - h))
      const dx = x - lands[0]
      const dy = y - lands[1]
      if (dx !== 0 || dy !== 0) {
        const o = toUser(page.getTransform(), 0, 0)
        const u = toUser(page.getTransform(), dx, dy)
        for (const id of ids) {
          const obj = doc.newIndirect(id)
          shiftAnnotationObject(doc, obj.resolve(), u[0] - o[0], u[1] - o[1])
        }
      }
    }
    return ids
  } finally {
    source.destroy()
  }
}
