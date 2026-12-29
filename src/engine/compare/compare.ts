import type * as Mupdf from 'mupdf'
import {
  VISUAL_DPI,
  type Anchor,
  type CompareResult,
  type PageRow,
  type PageSizePt,
  type TextChange,
  type VisualDiff
} from '@shared/compare/compare'
import { mupdfModule } from '../annotations/annotations'
import { extractLines } from '../text/text'
import { alignPages, textHashes, THUMB, type PagePrint } from './align'
import { diffTokens } from './diff'
import { cellDiff, greyThumb, type Rgb } from './visual'
import { pageWords, type Word } from './words'

export type CompareProgress = (stage: 'read' | 'text' | 'visual', done: number, total: number) => void

interface Side {
  readonly words: Word[][]
  readonly sizes: PageSizePt[]
}

function read(doc: Mupdf.Document, onPage: () => void): Side {
  const words: Word[][] = []
  const sizes: PageSizePt[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const page = doc.loadPage(i)
    try {
      const [x0, y0, x1, y1] = page.getBounds()
      sizes.push({ width: x1 - x0, height: y1 - y0 })
      words.push(pageWords(extractLines(page), i))
    } finally {
      page.destroy()
    }
    onPage()
  }
  return { words, sizes }
}

/** The page as the reader sees it (annotations included), as RGB at `dpi`. The caller destroys it. */
function render(doc: Mupdf.Document, i: number, dpi: number): Mupdf.Pixmap {
  const M = mupdfModule()
  const page = doc.loadPage(i)
  try {
    const s = dpi / 72
    return page.toPixmap(M.Matrix.scale(s, s), M.ColorSpace.DeviceRGB, false, true)
  } finally {
    page.destroy()
  }
}

/**
 * A view of the pixmap's pixels in WASM memory, not a copy (copying every
 * render made garbage collection the slowest part). Take it only after the
 * last allocation: a growing WASM memory detaches earlier views.
 */
const view = (pm: Mupdf.Pixmap): Rgb => ({
  width: pm.getWidth(),
  height: pm.getHeight(),
  pixels: pm.getPixels()
})

/** Runs `fn` over renders of a page on each side, then frees them. */
function withRenders<T>(
  a: Mupdf.Document,
  ia: number,
  b: Mupdf.Document,
  ib: number,
  dpi: number,
  fn: (a: Rgb, b: Rgb) => T
): T {
  const pa = render(a, ia, dpi)
  try {
    const pb = render(b, ib, dpi)
    try {
      return fn(view(pa), view(pb))
    } finally {
      pb.destroy()
    }
  } finally {
    pa.destroy()
  }
}

function prints(doc: Mupdf.Document, side: Side, thumbs: boolean): PagePrint[] {
  return side.words.map((w, i) => {
    let thumb: Uint8Array | null = null
    if (thumbs) {
      const pm = render(doc, i, 6)
      try {
        thumb = greyThumb(view(pm), THUMB)
      } finally {
        pm.destroy()
      }
    }
    return { hashes: textHashes(w.map((x) => x.text)), thumb }
  })
}

const after = (w: Word): Anchor | null => {
  const q = w.quads[w.quads.length - 1]
  return q ? { page: w.page, x: q[2] ?? 0, y: q[3] ?? 0, height: (q[7] ?? 0) - (q[3] ?? 0) } : null
}
const before = (w: Word): Anchor | null => {
  const q = w.quads[0]
  return q ? { page: w.page, x: q[0] ?? 0, y: q[1] ?? 0, height: (q[5] ?? 0) - (q[1] ?? 0) } : null
}

/**
 * Where an edit lands on a side it has no words on: between the word before
 * it and the one after. At a page break, the one on `page` (the page paired
 * with where the change is) wins, so a caret shows next to its change.
 */
function anchor(words: readonly Word[], at: number, page: number | undefined): Anchor | null {
  const prev = words[at - 1]
  const next = words[at]
  if (next && next.page === page) return before(next)
  if (prev) return after(prev)
  return next ? before(next) : null
}

/** Page pairs both ways (pairs and moved pages). */
interface Pairs {
  readonly toOld: ReadonlyMap<number, number>
  readonly toNew: ReadonlyMap<number, number>
}

function changes(a: readonly Word[], b: readonly Word[], pairs: Pairs): TextChange[] {
  return diffTokens(
    a.map((w) => w.text),
    b.map((w) => w.text)
  ).map((e) => {
    const old = a.slice(e.a0, e.a1)
    const neu = b.slice(e.b0, e.b1)
    return {
      kind: e.kind,
      oldText: old.map((w) => w.text).join(' '),
      newText: neu.map((w) => w.text).join(' '),
      old: old.map(({ page, quads }) => ({ page, quads })),
      new: neu.map(({ page, quads }) => ({ page, quads })),
      oldAt: old.length ? null : anchor(a, e.a0, pairs.toOld.get(neu[0]?.page ?? -1)),
      newAt: neu.length ? null : anchor(b, e.b0, pairs.toNew.get(old[0]?.page ?? -1))
    }
  })
}

/**
 * Compares two documents (D-038): aligns their pages, diffs their words in
 * reading order across the whole document (so text that only flowed onto the
 * next page isn't a change), and diffs each paired page's pixels.
 */
export function compareDocuments(
  a: Mupdf.Document,
  b: Mupdf.Document,
  progress: CompareProgress
): CompareResult {
  const total = a.countPages() + b.countPages()
  let done = 0
  const tick = (): void => {
    progress('read', ++done, total)
  }
  const sa = read(a, tick)
  const sb = read(b, tick)
  const textless = (s: Side): number => s.words.filter((w) => w.length < 3).length
  const thumbs = textless(sa) + textless(sb) > 0
  const rows: PageRow[] = alignPages(prints(a, sa, thumbs), prints(b, sb, thumbs), (i, n) => {
    progress('text', i, n)
  })

  // Text: the whole document in order, moved pages aside (diffed with their match).
  const movedA = new Set<number>()
  const movedB = new Set<number>()
  const deleted = new Set<number>()
  const inserted = new Set<number>()
  for (const r of rows) {
    if (r.kind === 'moved') {
      movedA.add(r.a)
      movedB.add(r.b)
    } else if (r.kind === 'deleted') deleted.add(r.a)
    else if (r.kind === 'inserted') inserted.add(r.b)
  }
  const pairs = {
    toOld: new Map(
      rows.flatMap((r) => (r.kind === 'pair' || r.kind === 'moved' ? [[r.b, r.a] as const] : []))
    ),
    toNew: new Map(
      rows.flatMap((r) => (r.kind === 'pair' || r.kind === 'moved' ? [[r.a, r.b] as const] : []))
    )
  }
  const stream = (s: Side, skip: Set<number>): Word[] => s.words.filter((_, i) => !skip.has(i)).flat()
  const text = changes(stream(sa, movedA), stream(sb, movedB), pairs)
    // A deleted or inserted page is reported as that; its words aren't listed again.
    .filter((c) => !(c.old.every((w) => deleted.has(w.page)) && c.new.every((w) => inserted.has(w.page))))
  for (const r of rows)
    if (r.kind === 'moved') text.push(...changes(sa.words[r.a] ?? [], sb.words[r.b] ?? [], pairs))

  // Pixels, pair by pair.
  const visual: VisualDiff[] = []
  const paired = rows.flatMap((r, row) => (r.kind === 'pair' || r.kind === 'moved' ? [{ r, row }] : []))
  paired.forEach(({ r, row }, k) => {
    const d = withRenders(a, r.a, b, r.b, VISUAL_DPI, cellDiff)
    const pa = sa.sizes[r.a]
    const pb = sb.sizes[r.b]
    const sizeChanged =
      !!pa && !!pb && (Math.abs(pa.width - pb.width) > 0.5 || Math.abs(pa.height - pb.height) > 0.5)
    visual.push({ row, ...d, sizeChanged })
    progress('visual', k + 1, paired.length)
  })

  return {
    old: { sizes: sa.sizes },
    new: { sizes: sb.sizes },
    rows,
    text,
    visual,
    textless: {
      old: sa.words.filter((w) => w.length === 0).length,
      new: sb.words.filter((w) => w.length === 0).length
    }
  }
}
