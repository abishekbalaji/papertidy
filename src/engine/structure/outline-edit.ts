import type * as Mupdf from 'mupdf'
import type { BookmarkDest, NewBookmark, OutlinePath } from '@shared/document/structure'
import { invertMatrix, transformPoint } from '../content/gstate'

/**
 * Bookmark editing (M16, D-039) on the /Outlines objects themselves, so a
 * moved bookmark keeps its colour, style and action (the iterator's delete
 * and insert drop them, S71). Paths index children as `loadOutline()` lists
 * them (First → Next). Every edit rewrites the links it touches and then
 * every /Count, as ISO 32000 says: open items count their visible
 * descendants, closed ones minus their children, the root all visible items.
 */

/** The outline root, created when `create` and missing. */
function root(doc: Mupdf.PDFDocument, create: boolean): Mupdf.PDFObject | null {
  const catalog = doc.getTrailer().get('Root')
  const o = catalog.get('Outlines')
  if (o.isDictionary()) return o
  if (!create) return null
  const made = doc.addObject({ Type: doc.newName('Outlines') })
  catalog.put('Outlines', made)
  return made
}

export function children(o: Mupdf.PDFObject): Mupdf.PDFObject[] {
  const out: Mupdf.PDFObject[] = []
  const seen = new Set<number>()
  for (let k = o.get('First'); k.isDictionary(); k = k.get('Next')) {
    // A malformed outline may loop: stop at a repeat.
    const n = k.isIndirect() ? k.asIndirect() : -1
    if (n >= 0 && seen.has(n)) break
    if (n >= 0) seen.add(n)
    out.push(k)
  }
  return out
}

/** The item at `path` (the root for []), or null. */
export function itemAt(doc: Mupdf.PDFDocument, path: OutlinePath): Mupdf.PDFObject | null {
  let o = root(doc, false)
  for (const i of path) {
    if (!o) return null
    o = children(o)[i] ?? null
  }
  return o
}

/** Makes `kids` the children of `parent`, in order. */
function relink(parent: Mupdf.PDFObject, kids: readonly Mupdf.PDFObject[]): void {
  kids.forEach((c, i) => {
    c.put('Parent', parent)
    const prev = kids[i - 1]
    const next = kids[i + 1]
    if (prev) c.put('Prev', prev)
    else c.delete('Prev')
    if (next) c.put('Next', next)
    else c.delete('Next')
  })
  const first = kids[0]
  const last = kids[kids.length - 1]
  if (first && last) {
    parent.put('First', first)
    parent.put('Last', last)
  } else {
    parent.delete('First')
    parent.delete('Last')
  }
}

const isOpen = (o: Mupdf.PDFObject): boolean => {
  const c = o.get('Count')
  return c.isNumber() && c.asNumber() > 0
}

/** Rewrites /Count below `o`; returns how many items show under it when it's open. */
function recount(o: Mupdf.PDFObject, isRoot: boolean): number {
  const kids = children(o)
  let shown = 0
  for (const k of kids) {
    const below = recount(k, false)
    shown += 1 + (isOpen(k) ? below : 0)
  }
  if (kids.length === 0) o.delete('Count')
  else if (isRoot) o.put('Count', shown)
  else o.put('Count', isOpen(o) ? shown : -kids.length)
  return shown
}

function finish(doc: Mupdf.PDFDocument): void {
  const r = root(doc, false)
  if (r) recount(r, true)
}

/** Opens `o` (so the item put inside shows). */
function open(o: Mupdf.PDFObject, isRoot: boolean): void {
  if (!isRoot) o.put('Count', 1)
}

/** An XYZ destination: the page and a page-space point, written in user space; null keeps the reader's. */
function destination(doc: Mupdf.PDFDocument, d: BookmarkDest): Mupdf.PDFObject {
  const page = doc.loadPage(d.page)
  let left: number | null = null
  let top: number | null = null
  try {
    if (d.x !== null || d.y !== null) {
      const inv = invertMatrix(page.getTransform())
      const [ux, uy] = transformPoint(inv, d.x ?? 0, d.y ?? 0)
      left = d.x === null ? null : Math.round(ux * 100) / 100
      top = d.y === null ? null : Math.round(uy * 100) / 100
    }
  } finally {
    page.destroy()
  }
  const arr = doc.newArray()
  arr.push(doc.findPage(d.page))
  arr.push(doc.newName('XYZ'))
  arr.push(left === null ? doc.newNull() : left)
  arr.push(top === null ? doc.newNull() : top)
  arr.push(doc.newNull())
  return arr
}

function newItem(doc: Mupdf.PDFDocument, b: NewBookmark): Mupdf.PDFObject {
  const item = doc.addObject({ Title: doc.newString(b.title) })
  item.put('Dest', destination(doc, b.dest))
  const kids = (b.children ?? []).map((c) => newItem(doc, c))
  if (kids.length > 0) {
    relink(item, kids)
    if (b.open) item.put('Count', 1)
  }
  return item
}

/** True when `path` names an item (not the root). */
export function exists(doc: Mupdf.PDFDocument, path: OutlinePath): boolean {
  return path.length > 0 && itemAt(doc, path) !== null
}

export function addBookmark(
  doc: Mupdf.PDFDocument,
  parent: OutlinePath,
  index: number,
  b: NewBookmark
): void {
  const p = parent.length === 0 ? root(doc, true) : itemAt(doc, parent)
  if (!p) throw new Error('NOT_FOUND')
  const kids = children(p)
  kids.splice(Math.min(Math.max(0, index), kids.length), 0, newItem(doc, b))
  relink(p, kids)
  open(p, parent.length === 0)
  finish(doc)
}

export function renameBookmark(doc: Mupdf.PDFDocument, path: OutlinePath, title: string): void {
  const item = itemAt(doc, path)
  if (!item || path.length === 0) throw new Error('NOT_FOUND')
  item.put('Title', doc.newString(title))
}

/** Removes the items (with everything under them). Paths are resolved before anything moves. */
export function deleteBookmarks(doc: Mupdf.PDFDocument, paths: readonly OutlinePath[]): void {
  const items = paths.map((p) => itemAt(doc, p)).filter((o): o is Mupdf.PDFObject => o !== null)
  for (const item of items) {
    const parent = item.get('Parent')
    if (!parent.isDictionary()) continue
    relink(
      parent,
      children(parent).filter(
        (k) => !k.isIndirect() || !item.isIndirect() || k.asIndirect() !== item.asIndirect()
      )
    )
  }
  finish(doc)
}

/** True when `inner` is `outer` or inside it. */
export const within = (inner: OutlinePath, outer: OutlinePath): boolean =>
  outer.length <= inner.length && outer.every((v, i) => inner[i] === v)

/**
 * Moves the item at `from` to be child `index` of `parent` (index among the
 * parent's children without the moved item). Not into itself.
 */
export function moveBookmark(
  doc: Mupdf.PDFDocument,
  from: OutlinePath,
  parent: OutlinePath,
  index: number
): void {
  if (within(parent, from)) throw new Error('BAD_VALUE')
  const item = itemAt(doc, from)
  const target = parent.length === 0 ? root(doc, false) : itemAt(doc, parent)
  if (!item || !target || from.length === 0) throw new Error('NOT_FOUND')
  const same = (k: Mupdf.PDFObject): boolean =>
    k.isIndirect() && item.isIndirect() && k.asIndirect() === item.asIndirect()
  const oldParent = item.get('Parent')
  if (oldParent.isDictionary())
    relink(
      oldParent,
      children(oldParent).filter((k) => !same(k))
    )
  const kids = children(target).filter((k) => !same(k))
  kids.splice(Math.min(Math.max(0, index), kids.length), 0, item)
  relink(target, kids)
  open(target, parent.length === 0)
  finish(doc)
}

/** Bookmarks from headings (M16): replaces the outline, or adds after it. */
export function setBookmarks(
  doc: Mupdf.PDFDocument,
  items: readonly NewBookmark[],
  mode: 'replace' | 'append'
): void {
  const r = root(doc, true)
  if (!r) return
  const kept = mode === 'append' ? children(r) : []
  relink(r, [...kept, ...items.map((b) => newItem(doc, b))])
  finish(doc)
}
