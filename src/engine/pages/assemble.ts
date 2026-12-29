import type * as Mupdf from 'mupdf'
import type { EngineErrorCode, MergeSource, NUpOptions, SplitPlan } from '@shared/engine-types'
import { mupdfModule } from '../annotations/annotations'
import { insertFrom, rearrange } from './pages'
import { openSource } from '../core/source'
import { cm, displayMatrix, fitMatrix, rotationOf, wrapPage, type Matrix } from './resize'

/**
 * New documents from pages of others (M5: extract, split, merge,
 * interleave). Sources are private copies (insertFrom takes their
 * annotations' /P away); outputs are fresh documents.
 */

type OutlineItem = NonNullable<ReturnType<Mupdf.PDFDocument['loadOutline']>>[number]

/** An output's save options: fresh documents can be compacted. */
export const OUTPUT_OPTIONS = 'garbage=compact,compress'

/** A new document holding `pages` of `src`, with the bookmarks that point into them. */
export function extractDocument(src: Mupdf.PDFDocument, pages: readonly number[]): Mupdf.PDFDocument {
  const dst = new (mupdfModule().PDFDocument)()
  insertFrom(dst, src, pages, 0)
  const map = new Map<number, number>()
  pages.forEach((p, i) => {
    if (!map.has(p)) map.set(p, i)
  })
  copyOutline(src, dst, map)
  return dst
}

export type Assembled =
  | { readonly ok: true; readonly doc: Mupdf.PDFDocument }
  | { readonly ok: false; readonly code: EngineErrorCode; readonly source: string }

/**
 * Merge: each source's pages, one file after another. Each file's bookmarks
 * go under a new top-level bookmark named after it (at its first page).
 */
export function mergeDocuments(
  sources: readonly MergeSource[],
  progress: (filesDone: number) => void
): Assembled {
  const dst = new (mupdfModule().PDFDocument)()
  let done = 0
  for (const s of sources) {
    const src = openSource(s.bytes, s.password)
    if (!src.ok) {
      dst.destroy()
      return { ok: false, code: src.code, source: s.name }
    }
    try {
      const n = src.doc.countPages()
      if (s.pages.length === 0 || !s.pages.every((p) => Number.isInteger(p) && p >= 0 && p < n)) {
        dst.destroy()
        return { ok: false, code: 'NO_SUCH_PAGE', source: s.name }
      }
      const start = dst.countPages()
      insertFrom(dst, src.doc, s.pages, start)
      const map = new Map<number, number>()
      s.pages.forEach((p, i) => {
        if (!map.has(p)) map.set(p, start + i)
      })
      copyOutline(src.doc, dst, map, { title: s.name.replace(/\.pdf$/i, ''), page: start })
    } finally {
      src.doc.destroy()
    }
    progress(++done)
  }
  return { ok: true, doc: dst }
}

/**
 * Interleave (duplex scans): fronts and backs alternate, front 1, back 1,
 * front 2… With `reverseBacks`, the backs file runs last page first (a stack
 * scanned upside down). If one file is longer, its extra pages go at the end.
 */
export function interleaveDocuments(
  fronts: MergeSource,
  backs: MergeSource,
  reverseBacks: boolean
): Assembled {
  const dst = new (mupdfModule().PDFDocument)()
  const sides: number[] = []
  for (const s of [fronts, backs]) {
    const src = openSource(s.bytes, s.password)
    if (!src.ok) {
      dst.destroy()
      return { ok: false, code: src.code, source: s.name }
    }
    try {
      const n = src.doc.countPages()
      insertFrom(
        dst,
        src.doc,
        Array.from({ length: n }, (_, i) => i),
        dst.countPages()
      )
      sides.push(n)
    } finally {
      src.doc.destroy()
    }
  }
  const [a = 0, b = 0] = sides
  rearrange(dst, interleaveOrder(a, b, reverseBacks))
  return { ok: true, doc: dst }
}

/** With `a` front pages then `b` back pages: the order front, back, front, back… */
export function interleaveOrder(a: number, b: number, reverseBacks: boolean): number[] {
  const order: number[] = []
  for (let k = 0; k < Math.max(a, b); k++) {
    if (k < a) order.push(k)
    if (k < b) order.push(a + (reverseBacks ? b - 1 - k : k))
  }
  return order
}

/**
 * Copies `src`'s outline into `dst` (appended at the top level, or under a
 * new top-level item titled `under`). Destinations move through `map`
 * (source page index → page index in dst); items whose page isn't there are
 * left out unless they have children that are kept (then they stay, without
 * a destination). Returns the number of items written.
 */
export function copyOutline(
  src: Mupdf.PDFDocument,
  dst: Mupdf.PDFDocument,
  map: ReadonlyMap<number, number>,
  under?: { readonly title: string; readonly page: number }
): number {
  const kept = prune(src, dst, src.loadOutline() ?? [], map, 0)
  const it = dst.outlineIterator()
  // To the end of the top level.
  while (it.item() !== null && it.next() === 0) {
    /* walk */
  }
  if (under) {
    it.insert({ title: under.title, uri: pageUri(dst, under.page), open: false })
    if (kept.length === 0) return 1
    it.prev()
    it.down()
    return 1 + write(it, kept)
  }
  return write(it, kept)
}

interface Kept {
  readonly title: string
  readonly uri: string | undefined
  readonly open: boolean
  readonly down: readonly Kept[]
}

function prune(
  src: Mupdf.PDFDocument,
  dst: Mupdf.PDFDocument,
  items: readonly OutlineItem[],
  map: ReadonlyMap<number, number>,
  depth: number
): Kept[] {
  if (depth > 64) return []
  const out: Kept[] = []
  for (const item of items) {
    const down = prune(src, dst, item.down ?? [], map, depth + 1)
    const page = item.page !== undefined && item.page >= 0 ? map.get(item.page) : undefined
    let uri: string | undefined
    if (page !== undefined && item.uri) {
      try {
        const d = src.resolveLinkDestination(item.uri)
        uri = dst.formatLinkURI({ ...d, chapter: 0, page })
      } catch {
        uri = pageUri(dst, page)
      }
    } else if (item.uri && item.page === undefined && !item.uri.startsWith('#')) {
      uri = item.uri // a web link: it goes wherever it went
    }
    if (uri === undefined && down.length === 0) continue
    out.push({ title: item.title ?? '', uri, open: item.open, down })
  }
  return out
}

function write(it: Mupdf.OutlineIterator, items: readonly Kept[]): number {
  let n = 0
  for (const k of items) {
    it.insert({ title: k.title, uri: k.uri, open: k.open })
    n++
    if (k.down.length > 0) {
      // insert() leaves the iterator after the new item: step back into it.
      it.prev()
      it.down()
      n += write(it, k.down)
      it.up()
      it.next()
    }
  }
  return n
}

function pageUri(doc: Mupdf.PDFDocument, page: number): string {
  return doc.formatLinkURI(new (mupdfModule().LinkDestination)(0, page, 'Fit'))
}

export interface Part {
  /** What goes after the base name: "01", or a bookmark's title. */
  readonly label: string
  readonly pages: readonly number[]
}

/** The parts a split makes (all but size, which needs saving to measure). */
export function planParts(src: Mupdf.PDFDocument, plan: SplitPlan): Part[] {
  const n = src.countPages()
  const numbered = (groups: readonly (readonly number[])[]): Part[] => {
    const width = Math.max(2, String(groups.length).length)
    return groups.map((pages, i) => ({ label: String(i + 1).padStart(width, '0'), pages }))
  }
  switch (plan.mode) {
    case 'ranges':
      return numbered(plan.groups.map((g) => g.filter((p) => p >= 0 && p < n)).filter((g) => g.length > 0))
    case 'every': {
      const groups: number[][] = []
      const size = Math.max(1, Math.floor(plan.pages))
      for (let s = 0; s < n; s += size) groups.push(range(s, Math.min(n, s + size)))
      return numbered(groups)
    }
    case 'bookmarks': {
      const starts = new Map<number, string>()
      for (const item of src.loadOutline() ?? []) {
        const p = item.page
        if (p !== undefined && p >= 0 && p < n && !starts.has(p)) starts.set(p, item.title ?? '')
      }
      const sorted = [...starts.keys()].sort((a, b) => a - b)
      if (sorted.length === 0) return []
      // Pages before the first bookmark form a part of their own.
      if ((sorted[0] ?? 0) > 0) {
        sorted.unshift(0)
        starts.set(0, '')
      }
      const width = Math.max(2, String(sorted.length).length)
      return sorted.map((start, i) => {
        const end = sorted[i + 1] ?? n
        const title = safeFileLabel(starts.get(start) ?? '')
        const number = String(i + 1).padStart(width, '0')
        return { label: title ? `${number} ${title}` : number, pages: range(start, end) }
      })
    }
    case 'size':
      return []
  }
}

/**
 * Split by size: each part takes as many pages as fit in `maxBytes`, found
 * by saving candidates (doubling, then halving). A page too big on its own
 * still gets a part (`oversized` lists those).
 */
export function planBySize(
  src: Mupdf.PDFDocument,
  maxBytes: number,
  progress: (pagesDone: number) => void
): { parts: Part[]; oversized: number[] } {
  const n = src.countPages()
  const parts: number[][] = []
  const oversized: number[] = []
  const sizeOf = (from: number, to: number): number => {
    const doc = extractDocument(src, range(from, to))
    try {
      const buf = doc.saveToBuffer(OUTPUT_OPTIONS)
      const size = buf.getLength()
      buf.destroy()
      return size
    } finally {
      doc.destroy()
    }
  }
  let start = 0
  while (start < n) {
    if (sizeOf(start, start + 1) > maxBytes) {
      oversized.push(start)
      parts.push([start])
      start++
      progress(start)
      continue
    }
    // Largest end with the part still fitting: grow by doubling, then binary search.
    let good = start + 1
    let step = 1
    let bad = n + 1
    while (good < n) {
      const next = Math.min(n, good + step)
      if (sizeOf(start, next) <= maxBytes) {
        good = next
        step *= 2
      } else {
        bad = next
        break
      }
    }
    while (bad - good > 1) {
      const mid = Math.floor((good + bad) / 2)
      if (sizeOf(start, mid) <= maxBytes) good = mid
      else bad = mid
    }
    parts.push(range(start, good))
    start = good
    progress(start)
  }
  const width = Math.max(2, String(parts.length).length)
  return {
    parts: parts.map((pages, i) => ({ label: String(i + 1).padStart(width, '0'), pages })),
    oversized
  }
}

/** [a, b) */
function range(a: number, b: number): number[] {
  return Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i)
}

/** A bookmark title as part of a file name: no path or reserved characters, at most 60 characters. */
export function safeFileLabel(title: string): string {
  let out = ''
  for (const ch of title) {
    if (ch < ' ' || '/\\:*?"<>|'.includes(ch)) out += ' '
    else out += ch
  }
  return out.replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 60).trim()
}

/**
 * N-up: a new document with 2 or 4 pages on each sheet, scaled to fit,
 * as they are shown (rotation applied). Annotations are baked into the
 * pages first so they print; links and form fields don't come along.
 */
export function nUpDocument(src: Mupdf.PDFDocument, opts: NUpOptions): Mupdf.PDFDocument {
  src.bake()
  const n = src.countPages()
  // Every page wrapped before any grafting: a graft map sizes itself to the
  // source's object count on first use, so objects added later are out of its range.
  const wrapped = Array.from({ length: n }, (_, i) => {
    const page = src.findPage(i)
    return { ...wrapPage(src, page), rot: rotationOf(page) }
  })
  const dst = new (mupdfModule().PDFDocument)()
  const map = dst.newGraftMap()
  const first = src.loadPage(0).getBounds()
  const fw = first[2] - first[0]
  const fh = first[3] - first[1]
  // 4-up: page 1's size; 2-up: page 1 turned (two portrait pages on a landscape sheet).
  const W = opts.sheet?.width ?? (opts.perSheet === 2 ? fh : fw)
  const H = opts.sheet?.height ?? (opts.perSheet === 2 ? fw : fh)
  const [cols, rows] = opts.perSheet === 4 ? [2, 2] : W >= H ? [2, 1] : [1, 2]
  const gap = opts.margin
  const cw = (W - 2 * opts.margin - (cols - 1) * gap) / cols
  const ch = (H - 2 * opts.margin - (rows - 1) * gap) / rows
  const sheetOf = new Map<number, number>()
  for (let start = 0; start < n; start += opts.perSheet) {
    let content = ''
    const xo: Record<string, Mupdf.PDFObject> = {}
    for (let k = 0; k < opts.perSheet && start + k < n; k++) {
      const i = start + k
      sheetOf.set(i, start / opts.perSheet)
      const w = wrapped[i]
      if (!w) continue
      const { xobj, box, rot } = w
      const bw = box[2] - box[0]
      const bh = box[3] - box[1]
      const [dw, dh] = rot % 180 !== 0 ? [bh, bw] : [bw, bh]
      const col = opts.order === 'across' ? k % cols : Math.floor(k / rows)
      const row = opts.order === 'across' ? Math.floor(k / cols) : k % rows
      const cx = opts.margin + col * (cw + gap)
      const cy = H - opts.margin - (row + 1) * ch - row * gap
      const [s, , , , tx, ty] = fitMatrix([0, 0, dw, dh], cw, ch)
      const place: Matrix = [s, 0, 0, s, cx + tx, cy + ty]
      xo[`P${k}`] = map.graftObject(xobj)
      content += `q ${cm(place)} ${cm(displayMatrix(box, rot))} /P${k} Do Q\n`
      if (opts.borders) {
        const r = [cx + tx, cy + ty, dw * s, dh * s].map((v) => Math.round(v * 100) / 100).join(' ')
        content += `q 0.5 w 0.6 G ${r} re S Q\n`
      }
    }
    dst.insertPage(-1, dst.addPage([0, 0, W, H], 0, dst.addObject({ XObject: xo }), content))
  }
  copyOutline(src, dst, sheetOf)
  return dst
}
