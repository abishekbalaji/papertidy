import type * as Mupdf from 'mupdf'

/**
 * Tables and columns for export (X2, D-046, spike S90).
 * - Ruled tables: MuPDF's own table finder (structured text with
 *   `table-hunt`) gives each table's grid and, per cell, whether a line
 *   bounds it on the left and top; a missing line inside the grid merges
 *   cells. Its text is assigned to cells from the ordinary pass, character
 *   by character.
 * - Tables without lines: rows of text sharing a baseline, at least 3 rows
 *   of at least 2 cells, falling into at least 3 columns, with short cells
 *   (pdf2docx's "stream tables", stricter, so prose and label lists stay
 *   paragraphs).
 * - Page columns: text blocks standing side by side in 2 or more x bands.
 */

export type Box = readonly [number, number, number, number]

export interface Run {
  text: string
  bold: boolean
  italic: boolean
  size: number
}

export interface PlacedChar {
  readonly c: string
  /** The character's box, page space. */
  readonly x0: number
  readonly x1: number
  readonly bold: boolean
  readonly italic: boolean
  readonly size: number
}

export interface RawLine {
  runs: Run[]
  readonly bbox: Box
  readonly chars: PlacedChar[]
}

export interface Grid {
  /** Column edges (n + 1) and row edges (m + 1), page space. */
  readonly xs: readonly number[]
  readonly ys: readonly number[]
  /** [row][col]: a line on the cell's left / top edge. Ruled tables only. */
  readonly left: readonly (readonly boolean[])[] | null
  readonly top: readonly (readonly boolean[])[] | null
}

/** A cell's lines; null where a merged cell covers it. */
export interface GridCell {
  readonly lines: RawLine[]
  readonly colSpan: number
  readonly rowSpan: number
}

export interface FilledGrid {
  readonly grid: Grid
  readonly cells: readonly (readonly (GridCell | null)[])[]
  /** Column widths, points. */
  readonly widths: readonly number[]
}

// --- ruled tables (MuPDF's table-hunt) ---------------------------------------------

interface JsonBlock {
  readonly type?: string
  readonly raw?: string
  readonly contents?: readonly JsonBlock[]
  readonly xpos?: readonly number[]
  readonly ypos?: readonly number[]
  readonly flags?: readonly (readonly number[])[]
}

/** MuPDF's grid cell flags: a line on the left edge, a line on the top edge. */
const EDGE_LEFT = 4
const EDGE_TOP = 8

/** The page's ruled tables, as MuPDF's table finder sees them. */
export function ruledGrids(page: Mupdf.Page): Grid[] {
  const st = page.toStructuredText('table-hunt,vectors')
  let json: { blocks?: readonly JsonBlock[] }
  try {
    json = JSON.parse(st.asJSON()) as { blocks?: readonly JsonBlock[] }
  } finally {
    st.destroy()
  }
  const out: Grid[] = []
  const visit = (b: JsonBlock): void => {
    const grid = b.raw === 'Table' ? b.contents?.find((c) => c.type === 'grid') : undefined
    if (grid?.xpos && grid.ypos && grid.flags && grid.xpos.length >= 3 && grid.ypos.length >= 2) {
      const n = grid.xpos.length - 1
      const m = grid.ypos.length - 1
      const flag = (r: number, c: number): number => grid.flags?.[r]?.[c] ?? 0
      out.push({
        xs: grid.xpos,
        ys: grid.ypos,
        left: Array.from({ length: m }, (_, r) =>
          Array.from({ length: n }, (_, c) => (flag(r, c) & EDGE_LEFT) !== 0)
        ),
        top: Array.from({ length: m }, (_, r) =>
          Array.from({ length: n }, (_, c) => (flag(r, c) & EDGE_TOP) !== 0)
        )
      })
      return
    }
    for (const c of b.contents ?? []) visit(c)
  }
  for (const b of json.blocks ?? []) visit(b)
  return out
}

// --- tables without lines ------------------------------------------------------------

const MIN_ROWS = 3
const MIN_COLS = 3
/** Cells this long, or this wordy on average, are prose, not a table. */
const MAX_CELL_CHARS = 40
const MAX_AVG_WORDS = 4

const lineText = (l: RawLine): string => l.runs.map((r) => r.text).join('')
const midY = (b: Box): number => (b[1] + b[3]) / 2

/** Lines grouped into rows by their vertical middle, top to bottom; each row left to right. */
function rows(lines: readonly RawLine[]): RawLine[][] {
  const sorted = [...lines].sort((a, b) => midY(a.bbox) - midY(b.bbox))
  const out: RawLine[][] = []
  for (const l of sorted) {
    const last = out[out.length - 1]
    const ref = last?.[0]
    const h = l.bbox[3] - l.bbox[1]
    if (last && ref && Math.abs(midY(ref.bbox) - midY(l.bbox)) < h * 0.4) last.push(l)
    else out.push([l])
  }
  for (const r of out) r.sort((a, b) => a.bbox[0] - b.bbox[0])
  return out
}

/** Merged x intervals of the cells. */
function columnsOf(rowsIn: readonly RawLine[][]): [number, number][] {
  const spans = rowsIn.flat().map((l): [number, number] => [l.bbox[0], l.bbox[2]])
  spans.sort((a, b) => a[0] - b[0])
  const out: [number, number][] = []
  for (const s of spans) {
    const last = out[out.length - 1]
    // A gutter narrower than 4 pt doesn't separate columns.
    if (last && s[0] <= last[1] + 4) last[1] = Math.max(last[1], s[1])
    else out.push([s[0], s[1]])
  }
  return out
}

function isTable(rowsIn: readonly RawLine[][]): [number, number][] | null {
  if (rowsIn.length < MIN_ROWS) return null
  const cols = columnsOf(rowsIn)
  if (cols.length < MIN_COLS) return null
  const cells = rowsIn.flat()
  const texts = cells.map((l) => lineText(l).trim())
  if (texts.some((t) => t.length > MAX_CELL_CHARS)) return null
  const words = texts.reduce((n, t) => n + t.split(/\s+/).filter(Boolean).length, 0)
  if (words / cells.length > MAX_AVG_WORDS) return null
  // Each row's cells in distinct columns; each column used by half the rows or more.
  const colOf = (l: RawLine): number =>
    cols.findIndex(([a, b]) => l.bbox[0] >= a - 0.5 && l.bbox[2] <= b + 0.5)
  const used = new Array<number>(cols.length).fill(0)
  for (const r of rowsIn) {
    const seen = new Set<number>()
    for (const l of r) {
      const k = colOf(l)
      if (k < 0 || seen.has(k)) return null
      seen.add(k)
      used[k] = (used[k] ?? 0) + 1
    }
  }
  return used.every((u) => u * 2 >= rowsIn.length) ? cols : null
}

/** Tables without lines among `lines` (the page's, outside ruled tables). */
export function unruledGrids(lines: readonly RawLine[]): Grid[] {
  const all = rows(lines)
  const out: Grid[] = []
  const height = (r: readonly RawLine[]): number => Math.max(...r.map((l) => l.bbox[3] - l.bbox[1]))
  const y = (r: readonly RawLine[]): number => midY(r[0]?.bbox ?? [0, 0, 0, 0])
  const multi = (k: number): boolean => (all[k]?.length ?? 0) >= 2
  let start = 0
  while (start < all.length) {
    if (!multi(start)) {
      start++
      continue
    }
    // The run of multi-cell rows from here, none further than 2.5 lines from the one before.
    let end = start + 1
    while (end < all.length && multi(end)) {
      const prev = all[end - 1] ?? []
      if (y(all[end] ?? []) - y(prev) > 2.5 * height(prev)) break
      end++
    }
    const group = all.slice(start, end)
    const cols = isTable(group)
    if (cols) {
      const xs = [cols[0]?.[0] ?? 0]
      for (let k = 1; k < cols.length; k++) xs.push(((cols[k - 1]?.[1] ?? 0) + (cols[k]?.[0] ?? 0)) / 2)
      xs.push(cols[cols.length - 1]?.[1] ?? 0)
      const boxes = group.map((r) => [
        Math.min(...r.map((l) => l.bbox[1])),
        Math.max(...r.map((l) => l.bbox[3]))
      ])
      const ys = [boxes[0]?.[0] ?? 0]
      for (let k = 1; k < boxes.length; k++) ys.push(((boxes[k - 1]?.[1] ?? 0) + (boxes[k]?.[0] ?? 0)) / 2)
      ys.push(boxes[boxes.length - 1]?.[1] ?? 0)
      out.push({ xs, ys, left: null, top: null })
    }
    start = end
  }
  return out
}

// --- filling a grid ----------------------------------------------------------------------

const inside = (g: Grid, l: RawLine): boolean => {
  const x = (l.bbox[0] + l.bbox[2]) / 2
  const y = midY(l.bbox)
  return (
    x >= (g.xs[0] ?? 0) - 1 &&
    x <= (g.xs[g.xs.length - 1] ?? 0) + 1 &&
    y >= (g.ys[0] ?? 0) - 1 &&
    y <= (g.ys[g.ys.length - 1] ?? 0) + 1
  )
}

/** The lines a grid takes (their middle inside it). */
export function linesIn(g: Grid, lines: readonly RawLine[]): RawLine[] {
  return lines.filter((l) => inside(g, l))
}

const slot = (edges: readonly number[], v: number): number => {
  for (let k = 1; k < edges.length - 1; k++) if (v < (edges[k] ?? 0)) return k - 1
  return edges.length - 2
}

/** Splits a line's characters into runs. */
function toRuns(chars: readonly PlacedChar[]): Run[] {
  const out: Run[] = []
  for (const ch of chars) {
    const last = out[out.length - 1]
    if (last && last.bold === ch.bold && last.italic === ch.italic && Math.abs(last.size - ch.size) < 0.6)
      last.text += ch.c
    else out.push({ text: ch.c, bold: ch.bold, italic: ch.italic, size: ch.size })
  }
  return out
}

/** The grid's cells, merged where a ruled table has no line between them, each with its text. */
export function fillGrid(g: Grid, lines: readonly RawLine[]): FilledGrid {
  const n = g.xs.length - 1
  const m = g.ys.length - 1
  // Cell text: each line's characters, by the column each falls in.
  const text: RawLine[][][] = Array.from({ length: m }, () => Array.from({ length: n }, () => []))
  for (const l of linesIn(g, lines)) {
    const r = slot(g.ys, midY(l.bbox))
    const byCol = new Map<number, PlacedChar[]>()
    for (const ch of l.chars) {
      const c = slot(g.xs, (ch.x0 + ch.x1) / 2)
      const list = byCol.get(c) ?? []
      list.push(ch)
      byCol.set(c, list)
    }
    for (const [c, chars] of byCol) {
      const xs = chars.map((ch) => [ch.x0, ch.x1]).flat()
      text[r]?.[c]?.push({
        runs: toRuns(chars),
        bbox: [Math.min(...xs), l.bbox[1], Math.max(...xs), l.bbox[3]],
        chars
      })
    }
  }
  const covered = Array.from({ length: m }, () => new Array<boolean>(n).fill(false))
  const cells: (GridCell | null)[][] = Array.from({ length: m }, () =>
    new Array<GridCell | null>(n).fill(null)
  )
  for (let r = 0; r < m; r++)
    for (let c = 0; c < n; c++) {
      if (covered[r]?.[c]) continue
      let colSpan = 1
      let rowSpan = 1
      if (g.left && g.top) {
        while (c + colSpan < n && !g.left[r]?.[c + colSpan]) colSpan++
        const openBelow = (rr: number): boolean => {
          for (let k = c; k < c + colSpan; k++) if (g.top?.[rr]?.[k]) return false
          return true
        }
        while (r + rowSpan < m && openBelow(r + rowSpan)) rowSpan++
      }
      const lines: RawLine[] = []
      for (let rr = r; rr < r + rowSpan; rr++)
        for (let cc = c; cc < c + colSpan; cc++) {
          if (rr !== r || cc !== c) {
            const row = covered[rr]
            if (row) row[cc] = true
          }
          lines.push(...(text[rr]?.[cc] ?? []))
        }
      const row = cells[r]
      if (row) row[c] = { lines, colSpan, rowSpan }
    }
  const widths = Array.from({ length: n }, (_, k) => (g.xs[k + 1] ?? 0) - (g.xs[k] ?? 0))
  return { grid: g, cells, widths }
}

// --- page columns --------------------------------------------------------------------------

/**
 * Text blocks standing side by side: the x bands of the blocks narrower
 * than 60 % of the text width, when there are 2 or more, each with 3 lines
 * or more, overlapping vertically. Returns the bands' count and the blocks
 * in them (by index), or null.
 */
export function pageColumns(blocks: readonly { readonly bbox: Box; readonly lines: number }[]): {
  count: number
  /** The blocks in the columns, column by column, top to bottom. */
  order: number[]
} | null {
  if (blocks.length < 2) return null
  const left = Math.min(...blocks.map((b) => b.bbox[0]))
  const right = Math.max(...blocks.map((b) => b.bbox[2]))
  const narrow = blocks
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.bbox[2] - b.bbox[0] < (right - left) * 0.6)
  const bands: { x0: number; x1: number; y0: number; y1: number; lines: number; members: number[] }[] = []
  for (const { b, i } of [...narrow].sort((p, q) => p.b.bbox[0] - q.b.bbox[0])) {
    const band = bands.find((s) => b.bbox[0] < s.x1 - 2 && b.bbox[2] > s.x0 + 2)
    if (band) {
      band.x0 = Math.min(band.x0, b.bbox[0])
      band.x1 = Math.max(band.x1, b.bbox[2])
      band.y0 = Math.min(band.y0, b.bbox[1])
      band.y1 = Math.max(band.y1, b.bbox[3])
      band.lines += b.lines
      band.members.push(i)
    } else
      bands.push({ x0: b.bbox[0], x1: b.bbox[2], y0: b.bbox[1], y1: b.bbox[3], lines: b.lines, members: [i] })
  }
  const real = bands.filter((s) => s.lines >= 3)
  if (real.length < 2) return null
  const overlap = real.every((s) => real.every((t) => s === t || (s.y0 < t.y1 && t.y0 < s.y1)))
  if (!overlap) return null
  const top = (i: number): number => blocks[i]?.bbox[1] ?? 0
  return {
    count: real.length,
    order: [...real]
      .sort((s, t) => s.x0 - t.x0)
      .flatMap((s) => [...s.members].sort((a, b) => top(a) - top(b)))
  }
}
