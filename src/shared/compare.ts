// Comparing two PDFs (M15): the result the engine sends the renderer, and the
// visual-diff threshold and regions both sides use (D-038).

/** Pages are rendered at 96 dpi for the visual diff, in cells of 4 × 4 pixels (3 pt). */
export const VISUAL_DPI = 96
export const CELL_PX = 4
export const CELL_PT = (CELL_PX * 72) / VISUAL_DPI

/** Pages at least this similar pair up; below it they count as deleted and inserted. */
export const PAIR_SIMILARITY = 0.3
/** A deleted and an inserted page at least this similar are one moved page. */
export const MOVED_SIMILARITY = 0.8

export type Rect4 = readonly [number, number, number, number]

/** One row of the side-by-side view, in display order (D-038). */
export type PageRow =
  | { readonly kind: 'pair'; readonly a: number; readonly b: number; readonly similarity: number }
  | { readonly kind: 'moved'; readonly a: number; readonly b: number; readonly similarity: number }
  | { readonly kind: 'deleted'; readonly a: number }
  | { readonly kind: 'inserted'; readonly b: number }

/** A word's place on its page: one quad (8 numbers, MuPDF page space) per line it spans. */
export interface WordSpot {
  readonly page: number
  readonly quads: readonly (readonly number[])[]
}

/** Where a change sits on a side it has no words on (a deletion, on the new side). */
export interface Anchor {
  readonly page: number
  readonly x: number
  readonly y: number
  readonly height: number
}

export interface TextChange {
  readonly kind: 'insert' | 'delete' | 'replace'
  readonly oldText: string
  readonly newText: string
  readonly old: readonly WordSpot[]
  readonly new: readonly WordSpot[]
  readonly oldAt: Anchor | null
  readonly newAt: Anchor | null
}

/** A paired (or moved) page's visual difference: the largest colour difference per cell. */
export interface VisualDiff {
  /** Index into `rows`. */
  readonly row: number
  readonly cols: number
  readonly rows: number
  readonly cells: Uint8Array
  /** The largest value in `cells` (0: the pages look the same). */
  readonly max: number
  /** The two pages' sizes differ (points, as displayed). */
  readonly sizeChanged: boolean
}

export interface PageSizePt {
  readonly width: number
  readonly height: number
}

export interface CompareResult {
  readonly old: { readonly sizes: readonly PageSizePt[] }
  readonly new: { readonly sizes: readonly PageSizePt[] }
  readonly rows: readonly PageRow[]
  readonly text: readonly TextChange[]
  readonly visual: readonly VisualDiff[]
  /** Pages with no text on either side (compared visually only). */
  readonly textless: { readonly old: number; readonly new: number }
}

/** Sensitivity 0–100 to a cell threshold: 100 shows any difference, 0 only full black/white flips. */
export function thresholdFor(sensitivity: number): number {
  const s = Math.min(100, Math.max(0, Math.round(sensitivity)))
  return Math.round(2.54 * (100 - s))
}

export const DEFAULT_SENSITIVITY = 50

/**
 * Boxes around the cells over `threshold`, in points: cells within `gap`
 * cells of each other join one region.
 */
export function regions(d: Pick<VisualDiff, 'cols' | 'rows' | 'cells'>, threshold: number, gap = 1): Rect4[] {
  const { cols, rows, cells } = d
  const seen = new Uint8Array(cells.length)
  const out: Rect4[] = []
  const stack: number[] = []
  for (let start = 0; start < cells.length; start++) {
    if (seen[start] || (cells[start] ?? 0) <= threshold) continue
    seen[start] = 1
    stack.push(start)
    let x0 = cols
    let y0 = rows
    let x1 = -1
    let y1 = -1
    while (stack.length > 0) {
      const c = stack.pop() ?? 0
      const cx = c % cols
      const cy = (c - cx) / cols
      x0 = Math.min(x0, cx)
      y0 = Math.min(y0, cy)
      x1 = Math.max(x1, cx)
      y1 = Math.max(y1, cy)
      for (let y = Math.max(0, cy - gap - 1); y <= Math.min(rows - 1, cy + gap + 1); y++)
        for (let x = Math.max(0, cx - gap - 1); x <= Math.min(cols - 1, cx + gap + 1); x++) {
          const n = y * cols + x
          if (seen[n] || (cells[n] ?? 0) <= threshold) continue
          seen[n] = 1
          stack.push(n)
        }
    }
    out.push([x0 * CELL_PT, y0 * CELL_PT, (x1 + 1) * CELL_PT, (y1 + 1) * CELL_PT])
  }
  return out
}

/** Counts for the summary. */
export interface CompareSummary {
  readonly inserted: number
  readonly deleted: number
  readonly replaced: number
  readonly wordsInserted: number
  readonly wordsDeleted: number
  readonly pagesInserted: number
  readonly pagesDeleted: number
  readonly pagesMoved: number
  readonly pagesVisual: number
  readonly pagesResized: number
}

const wordCount = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0)

export function summarize(
  r: Pick<CompareResult, 'rows' | 'text' | 'visual'>,
  threshold: number
): CompareSummary {
  let inserted = 0
  let deleted = 0
  let replaced = 0
  let wordsInserted = 0
  let wordsDeleted = 0
  for (const c of r.text) {
    if (c.kind === 'insert') inserted++
    else if (c.kind === 'delete') deleted++
    else replaced++
    wordsInserted += wordCount(c.newText)
    wordsDeleted += wordCount(c.oldText)
  }
  return {
    inserted,
    deleted,
    replaced,
    wordsInserted,
    wordsDeleted,
    pagesInserted: r.rows.filter((x) => x.kind === 'inserted').length,
    pagesDeleted: r.rows.filter((x) => x.kind === 'deleted').length,
    pagesMoved: r.rows.filter((x) => x.kind === 'moved').length,
    pagesVisual: r.visual.filter((v) => v.max > threshold).length,
    pagesResized: r.visual.filter((v) => v.sizeChanged).length
  }
}
