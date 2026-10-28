import type * as Mupdf from 'mupdf'
import { readPageContent } from '../content/page-content'
import { parseContent, type Operand, type Operation } from '../content/parse'

/**
 * Lossless optimizing (M12, D-035).
 *
 * Unused resources: a resource dictionary lists what its content streams
 * may name (fonts, images, forms, graphics states…). Entries no content
 * names are removed, so garbage collection can drop what they point to.
 * Usage is gathered over every content stream that uses a dictionary:
 * pages, form XObjects, annotation appearances, Type 3 glyphs, tiling
 * patterns and soft-mask groups. A dictionary used by content that doesn't
 * parse is left alone.
 *
 * Writing: `garbage=4` (also merges identical streams; "deduplicate" only
 * merges other objects, D-003), streams and fonts compressed, object
 * streams. Renders stay pixel-identical (S59).
 */

export const LOSSLESS_WRITE = 'garbage=4,compress,compress-fonts,compress-images,objstms'

/** Resource categories content names, and the operators that name them. */
const PRUNABLE = ['XObject', 'Font', 'ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'Properties'] as const
type Category = (typeof PRUNABLE)[number]

const DEVICE_SPACES = new Set([
  'DeviceGray',
  'DeviceRGB',
  'DeviceCMYK',
  'Pattern',
  'G',
  'RGB',
  'CMYK',
  'I',
  'Indexed'
])
const MAX_DEPTH = 12

interface Usage {
  /** Identifies the dictionary: its object number, or the object holding a direct one. */
  readonly key: string
  readonly dict: Mupdf.PDFObject
  readonly names: Record<Category, Set<string>>
  /** Some content using it couldn't be read: keep everything. */
  unknown: boolean
}

const nameOperand = (o: Operand | undefined): string | null =>
  o !== null && o !== undefined && typeof o === 'object' && 'kind' in o && o.kind === 'name' ? o.name : null

/** `resolve()` throws on a missing (null) object (D-003). */
const resolved = (o: Mupdf.PDFObject): Mupdf.PDFObject => (o.isNull() ? o : o.resolve())

class UsageMap {
  private readonly byKey = new Map<string, Usage>()
  private readonly visited = new Set<string>()

  /** The usage record of a resource dictionary; `owner` names a direct one by the object holding it. */
  of(dict: Mupdf.PDFObject, owner: string): Usage {
    const key = dict.isIndirect() ? `R${dict.asIndirect()}` : owner
    let u = this.byKey.get(key)
    if (!u) {
      u = {
        key,
        dict: resolved(dict),
        names: {
          XObject: new Set(),
          Font: new Set(),
          ExtGState: new Set(),
          ColorSpace: new Set(),
          Pattern: new Set(),
          Shading: new Set(),
          Properties: new Set()
        },
        unknown: false
      }
      this.byKey.set(key, u)
    }
    return u
  }

  all(): Iterable<Usage> {
    return this.byKey.values()
  }

  /** Visits a content-bearing stream once per resource dictionary it is read with. */
  firstVisit(stream: Mupdf.PDFObject, usage: Usage): boolean {
    if (!stream.isIndirect()) return true
    const key = `${stream.asIndirect()}@${usage.key}`
    if (this.visited.has(key)) return false
    this.visited.add(key)
    return true
  }
}

/** Names `ops` uses, by category. */
function namesUsed(ops: readonly Operation[], add: (c: Category, n: string) => void): void {
  for (const op of ops) {
    const first = nameOperand(op.operands[0])
    switch (op.op) {
      case 'Do':
        if (first) add('XObject', first)
        break
      case 'Tf':
        if (first) add('Font', first)
        break
      case 'gs':
        if (first) add('ExtGState', first)
        break
      case 'cs':
      case 'CS':
        if (first && !DEVICE_SPACES.has(first)) add('ColorSpace', first)
        break
      case 'scn':
      case 'SCN': {
        const last = nameOperand(op.operands[op.operands.length - 1])
        if (last) add('Pattern', last)
        break
      }
      case 'sh':
        if (first) add('Shading', first)
        break
      case 'BDC':
      case 'DP': {
        const props = nameOperand(op.operands[1])
        if (props) add('Properties', props)
        break
      }
      case 'BI': {
        const cs = op.inline?.dict['CS'] ?? op.inline?.dict['ColorSpace']
        const n = nameOperand(cs)
        if (n && !DEVICE_SPACES.has(n)) add('ColorSpace', n)
        break
      }
    }
  }
}

/**
 * Records what `ops` (read with resources `res`) names, then follows forms,
 * patterns, Type 3 fonts and soft masks to their own content.
 */
function visitContent(
  doc: Mupdf.PDFDocument,
  map: UsageMap,
  ops: readonly Operation[],
  res: Mupdf.PDFObject,
  owner: string,
  depth: number
): void {
  if (!res.isDictionary()) return
  const usage = map.of(res, owner)
  const used: [Category, string][] = []
  namesUsed(ops, (c, n) => {
    usage.names[c].add(n)
    used.push([c, n])
  })
  if (depth >= MAX_DEPTH) return
  for (const [c, n] of used) {
    const target = res.get(c, n)
    if (c === 'XObject' && target.isStream()) {
      const sub = target.get('Subtype')
      if (sub.isName() && sub.asName() === 'Form') visitStream(doc, map, target, res, owner, depth + 1)
    } else if (c === 'Pattern' && target.isStream()) {
      visitStream(doc, map, target, res, owner, depth + 1)
    } else if (c === 'Font') {
      visitType3(doc, map, target, res, owner, depth + 1)
    } else if (c === 'ExtGState') {
      // A soft mask's group is content too (get() throws on a missing object, D-003).
      const gs = resolved(target)
      const sm = gs.isDictionary() ? resolved(gs.get('SMask')) : gs
      const g = sm.isDictionary() ? sm.get('G') : sm
      if (g.isStream()) visitStream(doc, map, g, res, owner, depth + 1)
    }
  }
}

/** A form-like stream: its own /Resources, or else those it is drawn with. */
function visitStream(
  doc: Mupdf.PDFDocument,
  map: UsageMap,
  stream: Mupdf.PDFObject,
  parentRes: Mupdf.PDFObject,
  parentOwner: string,
  depth: number
): void {
  const own = stream.get('Resources')
  const res = own.isDictionary() ? own : parentRes
  const owner = own.isDictionary() ? `S${stream.isIndirect() ? stream.asIndirect() : 'direct'}` : parentOwner
  if (!res.isDictionary()) return
  const usage = map.of(res, owner)
  if (!map.firstVisit(stream, usage)) return
  let ops: Operation[]
  try {
    ops = parseContent(stream.readStream().asUint8Array())
  } catch {
    usage.unknown = true
    return
  }
  visitContent(doc, map, ops, res, owner, depth)
}

function visitType3(
  doc: Mupdf.PDFDocument,
  map: UsageMap,
  font: Mupdf.PDFObject,
  parentRes: Mupdf.PDFObject,
  parentOwner: string,
  depth: number
): void {
  const f = resolved(font)
  const sub = f.get('Subtype')
  if (!sub.isName() || sub.asName() !== 'Type3') return
  const procs = f.get('CharProcs')
  if (!procs.isDictionary()) return
  const own = f.get('Resources')
  procs.forEach((glyph) => {
    if (!glyph.isStream()) return
    if (own.isDictionary()) {
      // The font's resources serve every glyph: visit as if each glyph had them.
      const owner = `T${font.isIndirect() ? font.asIndirect() : 'direct'}`
      const usage = map.of(own, owner)
      if (!map.firstVisit(glyph, usage)) return
      try {
        visitContent(doc, map, parseContent(glyph.readStream().asUint8Array()), own, owner, depth)
      } catch {
        usage.unknown = true
      }
    } else visitStream(doc, map, glyph, parentRes, parentOwner, depth)
  })
}

/** The page's resources, found up the page tree, and a name for a direct dictionary's owner. */
function pageResources(
  doc: Mupdf.PDFDocument,
  pageIndex: number
): { res: Mupdf.PDFObject; owner: string } | null {
  let node = doc.findPage(pageIndex)
  for (let i = 0; i < 64 && node.isDictionary(); i++) {
    const r = node.get('Resources')
    if (r.isDictionary())
      return { res: r, owner: `N${node.isIndirect() ? node.asIndirect() : `p${pageIndex}`}` }
    node = node.get('Parent')
  }
  return null
}

/** Every appearance stream of an annotation (/N, /R, /D, each a stream or a dictionary of states). */
function appearanceStreams(annot: Mupdf.PDFObject): Mupdf.PDFObject[] {
  const out: Mupdf.PDFObject[] = []
  const ap = annot.get('AP')
  if (!ap.isDictionary()) return out
  for (const k of ['N', 'R', 'D']) {
    const v = ap.get(k)
    if (v.isStream()) out.push(v)
    else if (v.isDictionary())
      v.forEach((s) => {
        if (s.isStream()) out.push(s)
      })
  }
  return out
}

/** Removes resource entries no content names. Returns how many entries went. */
export function pruneUnusedResources(doc: Mupdf.PDFDocument): number {
  const map = new UsageMap()
  const empty = doc.newDictionary()
  for (let i = 0; i < doc.countPages(); i++) {
    const found = pageResources(doc, i)
    if (found) {
      const usage = map.of(found.res, found.owner)
      try {
        visitContent(doc, map, readPageContent(doc, i).ops, found.res, found.owner, 0)
      } catch {
        usage.unknown = true
      }
    }
    const annots = doc.findPage(i).get('Annots')
    if (!annots.isArray()) continue
    annots.forEach((a) => {
      for (const s of appearanceStreams(resolved(a))) visitStream(doc, map, s, empty, `A${i}`, 1)
    })
  }
  // A category dictionary (/Font 12 0 R) may be shared by several resource
  // dictionaries: it keeps what any of them uses, and nothing goes if any is unknown.
  const subs = new Map<string, { sub: Mupdf.PDFObject; names: Set<string>; unknown: boolean }>()
  for (const u of map.all()) {
    for (const c of PRUNABLE) {
      const sub = u.dict.get(c)
      if (!sub.isDictionary()) continue
      const key = sub.isIndirect() ? `C${sub.asIndirect()}` : `${u.key}/${c}`
      const entry = subs.get(key) ?? { sub: resolved(sub), names: new Set<string>(), unknown: false }
      for (const n of u.names[c]) entry.names.add(n)
      entry.unknown ||= u.unknown
      subs.set(key, entry)
    }
  }
  let removed = 0
  for (const { sub, names, unknown } of subs.values()) {
    if (unknown) continue
    const unused: string[] = []
    sub.forEach((_v, key) => {
      if (!names.has(String(key))) unused.push(String(key))
    })
    for (const k of unused) sub.delete(k)
    removed += unused.length
  }
  return removed
}
