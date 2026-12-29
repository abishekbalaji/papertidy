import type * as Mupdf from 'mupdf'
import type { EditableLink, LinkEditTarget } from '../../shared/engine-types'
import { openableExternalUrl } from '../../shared/constants'

/**
 * Adding, changing and removing links (M8). Link annotations are written to
 * /Annots directly (PDF objects, so the journal records them): MuPDF's
 * createLink/deleteLink misbehave on cached pages (S37). The engine re-syncs
 * MuPDF's cached pages after each step (undo + redo, see edit.ts).
 */

type Rect = readonly [number, number, number, number]

function toUser(m: Mupdf.Matrix, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = m
  const det = a * d - b * c || 1
  return [((x - e) * d - (y - f) * c) / det, ((y - f) * a - (x - e) * b) / det]
}

function toPage(m: Mupdf.Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/** A page-space rect as a /Rect in user space. */
function userRect(page: Mupdf.PDFPage, r: Rect): number[] {
  const m = page.getTransform()
  const p0 = toUser(m, r[0], r[1])
  const p1 = toUser(m, r[2], r[3])
  return [Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1])]
}

function pageRect(m: Mupdf.Matrix, rect: Mupdf.PDFObject): [number, number, number, number] {
  const v = [0, 1, 2, 3].map((k) => rect.get(k).asNumber())
  const p0 = toPage(m, v[0] ?? 0, v[1] ?? 0)
  const p1 = toPage(m, v[2] ?? 0, v[3] ?? 0)
  return [Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1])]
}

/** A web address PaperTidy writes into a link: http(s) or mailto, as the viewer would open (D-021). */
export function validLinkTarget(t: LinkEditTarget, pageCount: number): boolean {
  if (t.kind === 'page') return Number.isInteger(t.page) && t.page >= 0 && t.page < pageCount
  return t.uri.length <= 2000 && openableExternalUrl(t.uri) !== null
}

function action(doc: Mupdf.PDFDocument, t: LinkEditTarget): Mupdf.PDFObject {
  return t.kind === 'page'
    ? doc.addObject({ S: 'GoTo', D: [doc.findPage(t.page), doc.newName('XYZ'), null, null, null] })
    : doc.addObject({ S: 'URI', URI: doc.newString(t.uri) })
}

function annots(doc: Mupdf.PDFDocument, pageIndex: number): Mupdf.PDFObject {
  const page = doc.findPage(pageIndex)
  if (!page.get('Annots').isArray()) page.put('Annots', doc.newArray())
  return page.get('Annots')
}

/** Page index of a GoTo destination given as an explicit array; null otherwise (named, remote, …). */
function destPage(doc: Mupdf.PDFDocument, d: Mupdf.PDFObject): number | null {
  if (!d.isArray()) return null
  const ref = d.get(0)
  if (ref.isNumber()) return ref.asNumber()
  for (let p = 0; p < doc.countPages(); p++) if (doc.findPage(p).asIndirect() === ref.asIndirect()) return p
  return null
}

export function listLinks(doc: Mupdf.PDFDocument, pageIndex: number): EditableLink[] {
  const page = doc.loadPage(pageIndex)
  const m = page.getTransform()
  page.destroy()
  const out: EditableLink[] = []
  const list = doc.findPage(pageIndex).get('Annots')
  if (!list.isArray()) return out
  list.forEach((a) => {
    const o = a.resolve()
    const sub = o.get('Subtype')
    if (!sub.isName() || sub.asName() !== 'Link' || !a.isIndirect() || !o.get('Rect').isArray()) return
    const act = o.get('A')
    // Get on a missing (null) object throws in MuPDF.js (D-003).
    const s = act.isDictionary() ? act.get('S') : act
    let target: EditableLink['target'] = { kind: 'other' }
    if (s.isName() && s.asName() === 'URI' && act.get('URI').isString())
      target = { kind: 'uri', uri: act.get('URI').asString() }
    else if (s.isName() && s.asName() === 'GoTo') {
      const p = destPage(doc, act.get('D'))
      if (p !== null) target = { kind: 'page', page: p }
    } else if (o.get('Dest').isArray()) {
      const p = destPage(doc, o.get('Dest'))
      if (p !== null) target = { kind: 'page', page: p }
    }
    out.push({ id: a.asIndirect(), rect: pageRect(m, o.get('Rect')), target })
  })
  return out
}

export function linkIds(doc: Mupdf.PDFDocument, pageIndex: number): number[] {
  return listLinks(doc, pageIndex).map((l) => l.id)
}

export function addLink(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  rect: Rect,
  target: LinkEditTarget
): number {
  const page = doc.loadPage(pageIndex)
  const r = userRect(page, rect)
  page.destroy()
  const link = doc.addObject({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: r,
    BS: { W: 0 },
    F: 4,
    P: doc.findPage(pageIndex),
    A: action(doc, target)
  })
  annots(doc, pageIndex).push(link)
  return link.asIndirect()
}

export function editLink(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  change: { readonly rect?: Rect; readonly target?: LinkEditTarget }
): void {
  const list = annots(doc, pageIndex)
  for (let k = 0; k < list.length; k++) {
    const a = list.get(k)
    if (!a.isIndirect() || a.asIndirect() !== id) continue
    if (change.rect) {
      const page = doc.loadPage(pageIndex)
      a.put('Rect', userRect(page, change.rect))
      page.destroy()
    }
    if (change.target) {
      a.put('A', action(doc, change.target))
      a.delete('Dest')
    }
  }
}

export function deleteLinks(doc: Mupdf.PDFDocument, pageIndex: number, ids: readonly number[]): void {
  const list = annots(doc, pageIndex)
  for (let k = list.length - 1; k >= 0; k--) {
    const a = list.get(k)
    if (a.isIndirect() && ids.includes(a.asIndirect())) list.delete(k)
  }
}
