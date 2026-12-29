import type * as Mupdf from 'mupdf'
import { latin1, type ChangeKind } from '../../shared/signing/digital-signatures'

/**
 * What later incremental updates changed after a signed revision (M9,
 * D-007, S44). MuPDF's validateChangeHistory() reports nothing useful, so
 * PaperTidy compares objects itself:
 *
 * 1. The objects the later updates wrote: every `N G obj` after the signed
 *    revision's end, plus what any object stream there holds.
 * 2. Of those, the ones that existed in the signed revision and differ.
 * 3. Each is classified by its role in the document: page content,
 *    annotations, form fields, signatures, the page list… A page or
 *    /Annots change is looked at key by key, so a new note is an
 *    annotation change, not a content change.
 *
 * New objects don't count by themselves: they matter only through a
 * changed object that refers to them.
 */

type Role =
  | 'content'
  | 'pages'
  | 'forms'
  | 'annotations'
  | 'signatures'
  | 'metadata'
  | 'page'
  | 'pagetree'
  | 'catalog'
  | 'acroform'
  | 'annots'

/** Higher wins when an object has two roles (a font shared by the page and a comment is content). */
const RANK: Record<Role, number> = {
  page: 10,
  pagetree: 10,
  catalog: 10,
  acroform: 10,
  annots: 10,
  content: 7,
  pages: 6,
  forms: 4,
  annotations: 3,
  signatures: 2,
  metadata: 1
}

/** Keys that point back up or across (pages, parents, replies, link targets): not part of what holds them. */
const SKIP = new Set(['P', 'Parent', 'IRT', 'Dest', 'A', 'PA', 'AA'])
const PAGE_GEOMETRY = new Set(['MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Rotate', 'UserUnit'])

/** `o` resolved; PDFObject.Null has no document and can't resolve (D-003: a page with no /Annots). */
const deref = (o: Mupdf.PDFObject): Mupdf.PDFObject => (o.isNull() ? o : o.resolve())

const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)

function roles(doc: Mupdf.PDFDocument): Map<number, Role> {
  const map = new Map<number, Role>()
  const set = (n: number, r: Role): boolean => {
    const prev = map.get(n)
    if (prev !== undefined && RANK[prev] >= RANK[r]) return false
    map.set(n, r)
    return true
  }
  const walk = (o: Mupdf.PDFObject, role: Role, seen = new Set<number>()): void => {
    if (o.isIndirect()) {
      const n = o.asIndirect()
      if (seen.has(n)) return
      seen.add(n)
      set(n, role)
      o = o.resolve()
    }
    if (o.isDictionary())
      o.forEach((v, k) => {
        if (!SKIP.has(String(k))) walk(v, role, seen)
      })
    else if (o.isArray())
      o.forEach((v) => {
        walk(v, role, seen)
      })
  }
  const mark = (o: Mupdf.PDFObject, role: Role): void => {
    if (o.isIndirect()) set(o.asIndirect(), role)
  }

  const trailer = doc.getTrailer()
  const root = trailer.get('Root')
  mark(root, 'catalog')
  walk(trailer.get('Info'), 'metadata')
  if (root.isDictionary()) walk(root.get('Metadata'), 'metadata')

  // The page tree's nodes and the pages.
  const tree = (node: Mupdf.PDFObject, depth: number): void => {
    if (depth > 64 || !node.isDictionary()) return
    mark(node, 'pagetree')
    const kids = node.get('Kids')
    if (kids.isArray())
      kids.forEach((k) => {
        if (nameOf(k.get('Type')) === 'Pages') tree(k, depth + 1)
      })
    walk(node.get('Resources'), 'content')
  }
  if (root.isDictionary()) tree(root.get('Pages'), 0)
  const pages = doc.countPages()
  for (let i = 0; i < pages; i++) {
    const page = doc.findPage(i)
    mark(page, 'page')
    walk(page.get('Contents'), 'content')
    walk(page.get('Resources'), 'content')
    const annots = page.get('Annots')
    mark(annots, 'annots')
    if (annots.isArray())
      annots.forEach((a) => {
        walk(a, annotRole(a))
      })
  }

  // The form: its dictionary, then each field by type.
  const form = root.isDictionary() ? root.get('AcroForm') : root
  if (form.isDictionary()) {
    mark(form, 'acroform')
    walk(form.get('DR'), 'forms')
    const fields = (list: Mupdf.PDFObject, depth: number): void => {
      if (depth > 32 || !list.isArray()) return
      mark(list, 'acroform')
      list.forEach((f) => {
        walk(f, fieldRole(f))
        fields(f.get('Kids'), depth + 1)
      })
    }
    fields(form.get('Fields'), 0)
  }
  return map
}

function isSigField(o: Mupdf.PDFObject): boolean {
  return o.isDictionary() && nameOf(o.getInheritable('FT')) === 'Sig'
}

function fieldRole(o: Mupdf.PDFObject): Role {
  return isSigField(o) ? 'signatures' : 'forms'
}

function annotRole(a: Mupdf.PDFObject): Role {
  if (!a.isDictionary()) return 'annotations'
  if (nameOf(a.get('Subtype')) === 'Widget') return fieldRole(a)
  return 'annotations'
}

function changeOf(role: Role): ChangeKind {
  switch (role) {
    case 'content':
    case 'pages':
    case 'forms':
    case 'annotations':
    case 'signatures':
    case 'metadata':
      return role
    default:
      return 'other'
  }
}

/** Two objects are the same: dictionaries key by key, arrays item by item, references by number, streams by bytes. */
function same(a: Mupdf.PDFObject, b: Mupdf.PDFObject, depth = 0): boolean {
  if (depth > 32) return a.toString() === b.toString()
  if (a.isIndirect() || b.isIndirect())
    return a.isIndirect() && b.isIndirect() && a.asIndirect() === b.asIndirect()
  if (a.isDictionary() !== b.isDictionary() || a.isArray() !== b.isArray()) return false
  if (a.isDictionary()) {
    const keys = new Set<string>()
    a.forEach((_, k) => keys.add(String(k)))
    b.forEach((_, k) => keys.add(String(k)))
    for (const k of keys) if (!same(a.get(k), b.get(k), depth + 1)) return false
    return true
  }
  if (a.isArray()) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!same(a.get(i), b.get(i), depth + 1)) return false
    return true
  }
  return a.toString() === b.toString()
}

function sameObject(cur: Mupdf.PDFDocument, old: Mupdf.PDFDocument, n: number): boolean {
  const a = cur.newIndirect(n).resolve()
  const b = old.newIndirect(n).resolve()
  if (!same(a, b)) return false
  if (a.isStream() !== b.isStream()) return false
  if (!a.isStream()) return true
  const x = a.readRawStream().asUint8Array()
  const y = b.readRawStream().asUint8Array()
  if (x.length !== y.length) return false
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}

/** Object numbers the bytes after `end` define (directly, or inside object streams). */
function rewritten(bytes: Uint8Array, end: number, cur: Mupdf.PDFDocument): Set<number> {
  const tail = latin1(bytes.subarray(end))
  const nums = new Set<number>()
  for (const m of tail.matchAll(/(?:^|[\s>])(\d{1,9})\s+(\d{1,5})\s+obj\b/g)) nums.add(Number(m[1]))
  const total = cur.countObjects()
  for (const n of [...nums]) {
    if (n <= 0 || n >= total) {
      nums.delete(n)
      continue
    }
    const o = cur.newIndirect(n).resolve()
    const type = o.isDictionary() ? nameOf(o.get('Type')) : null
    if (type === 'ObjStm' && o.isStream()) {
      const first = o.get('First')
      const head = latin1(o.readStream().asUint8Array()).slice(0, first.isNumber() ? first.asNumber() : 0)
      const pairs = head.trim().split(/\s+/).map(Number)
      for (let i = 0; i < pairs.length; i += 2) {
        const k = pairs[i]
        if (k !== undefined && Number.isInteger(k) && k > 0) nums.add(k)
      }
    }
    if (type === 'ObjStm' || type === 'XRef') nums.delete(n)
  }
  return nums
}

/** The references in an array (or in the array a reference points to), as numbers. */
function refs(o: Mupdf.PDFObject): Set<number> {
  const out = new Set<number>()
  const arr = deref(o)
  if (arr.isArray())
    arr.forEach((x) => {
      if (x.isIndirect()) out.add(x.asIndirect())
    })
  return out
}

/** Added and removed members of two arrays of references, classified by `kind`. */
function membership(
  before: Mupdf.PDFObject,
  after: Mupdf.PDFObject,
  old: Mupdf.PDFDocument,
  cur: Mupdf.PDFDocument,
  kind: (o: Mupdf.PDFObject) => Role,
  out: Set<ChangeKind>
): void {
  const a = refs(before)
  const b = refs(after)
  for (const n of b) if (!a.has(n)) out.add(changeOf(kind(cur.newIndirect(n).resolve())))
  for (const n of a) if (!b.has(n)) out.add(changeOf(kind(old.newIndirect(n).resolve())))
}

function pageList(doc: Mupdf.PDFDocument): number[] {
  const out: number[] = []
  for (let i = 0; i < doc.countPages(); i++) out.push(doc.findPage(i).asIndirect())
  return out
}

/**
 * What changed in `bytes` after the revision that ends at `end` (a
 * signature's covered range). `cur` is `bytes` opened, `old` its first
 * `end` bytes opened; both are the caller's.
 */
export function changesAfter(
  bytes: Uint8Array,
  end: number,
  cur: Mupdf.PDFDocument,
  old: Mupdf.PDFDocument
): ChangeKind[] {
  if (end >= bytes.length) return []
  const out = new Set<ChangeKind>()
  const oldPages = pageList(old)
  const curPages = pageList(cur)
  if (oldPages.length !== curPages.length || oldPages.some((p, i) => p !== curPages[i])) out.add('pages')

  const curRoles = roles(cur)
  const oldRoles = roles(old)
  const oldTotal = old.countObjects()
  for (const n of rewritten(bytes, end, cur)) {
    if (n >= oldTotal) continue
    // A free entry in the signed revision is "new", not changed.
    if (old.newIndirect(n).resolve().isNull()) continue
    if (sameObject(cur, old, n)) continue
    const role = curRoles.get(n) ?? oldRoles.get(n)
    const a = old.newIndirect(n).resolve()
    const b = cur.newIndirect(n).resolve()
    switch (role) {
      case undefined:
        out.add('other')
        break
      case 'page': {
        const keys = new Set<string>()
        a.forEach((_, k) => keys.add(String(k)))
        b.forEach((_, k) => keys.add(String(k)))
        for (const k of keys) {
          if (same(a.get(k), b.get(k))) continue
          if (k === 'Annots') membership(a.get(k), b.get(k), old, cur, annotRole, out)
          else if (PAGE_GEOMETRY.has(k)) out.add('pages')
          else if (k !== 'Parent') out.add('content')
        }
        break
      }
      case 'annots':
        membership(a, b, old, cur, annotRole, out)
        break
      case 'pagetree': {
        const keys = new Set<string>()
        a.forEach((_, k) => keys.add(String(k)))
        b.forEach((_, k) => keys.add(String(k)))
        for (const k of keys)
          if (!['Kids', 'Count', 'Parent'].includes(k) && !same(a.get(k), b.get(k)))
            out.add(PAGE_GEOMETRY.has(k) ? 'pages' : 'content')
        break
      }
      case 'catalog': {
        const keys = new Set<string>()
        a.forEach((_, k) => keys.add(String(k)))
        b.forEach((_, k) => keys.add(String(k)))
        for (const k of keys) {
          if (same(a.get(k), b.get(k)) || k === 'Pages') continue
          if (k === 'AcroForm') {
            const fa = deref(a.get(k))
            const fb = deref(b.get(k))
            membership(
              fa.isDictionary() ? fa.get('Fields') : fa,
              fb.isDictionary() ? fb.get('Fields') : fb,
              old,
              cur,
              fieldRole,
              out
            )
          } else out.add(k === 'Metadata' ? 'metadata' : 'other')
        }
        break
      }
      case 'acroform': {
        // The form dictionary, or a /Fields (or /Kids) array.
        if (a.isArray() || b.isArray()) {
          membership(a, b, old, cur, fieldRole, out)
          break
        }
        const keys = new Set<string>()
        a.forEach((_, k) => keys.add(String(k)))
        b.forEach((_, k) => keys.add(String(k)))
        for (const k of keys) {
          if (same(a.get(k), b.get(k))) continue
          if (k === 'Fields') membership(a.get(k), b.get(k), old, cur, fieldRole, out)
          else out.add(k === 'SigFlags' ? 'signatures' : 'forms')
        }
        break
      }
      default:
        out.add(changeOf(role))
    }
  }
  const order: ChangeKind[] = ['content', 'pages', 'other', 'forms', 'annotations', 'signatures', 'metadata']
  return order.filter((k) => out.has(k))
}
