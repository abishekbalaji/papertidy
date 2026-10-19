import type { PageSize, ViewRotation } from '@shared/engine-types'
import { pageToPixel, type PageView } from '@shared/geometry'

/**
 * Pure layout math for the viewer: where every page sits in the scroll
 * content, which pages are visible, fit zooms and cursor-anchored zoom.
 * All positions are CSS pixels in content coordinates (0,0 = top-left of the
 * scrollable area). No DOM, so it's unit-tested in Node.
 */

/** 100 % zoom = physical size, as in Acrobat: 1 pt = 1/72 in, 1 CSS px = 1/96 in. */
export const CSS_PX_PER_PT = 96 / 72

export const ZOOM_MIN = 0.1
export const ZOOM_MAX = 16
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16] as const

export type LayoutMode = 'single' | 'continuous' | 'spread'

export interface LayoutOptions {
  readonly mode: LayoutMode
  /** Spread only: the first page sits alone on the right, like a book cover. */
  readonly coverPage: boolean
  readonly rotation: ViewRotation
  readonly zoom: number
  /** Gap between pages and rows, CSS px. */
  readonly gap: number
  /** Space around the content, CSS px. */
  readonly margin: number
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  mode: 'continuous',
  coverPage: true,
  rotation: 0,
  zoom: 1,
  gap: 12,
  margin: 16
}

export interface PageBox {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Row {
  readonly y: number
  readonly height: number
  readonly pages: readonly number[]
}

export interface DocLayout {
  readonly options: LayoutOptions
  readonly pages: readonly PageBox[]
  readonly rows: readonly Row[]
  /** Row index of each page. */
  readonly rowOfPage: readonly number[]
  readonly width: number
  readonly height: number
}

export interface Viewport {
  readonly width: number
  readonly height: number
}

export interface Scroll {
  readonly left: number
  readonly top: number
}

export function clampZoom(z: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
}

/** Page size as displayed (after view rotation), in points. */
export function displaySize(size: PageSize, rotation: ViewRotation): PageSize {
  return rotation === 90 || rotation === 270 ? { width: size.height, height: size.width } : size
}

/** Which page indices share a row. */
export function groupRows(pageCount: number, mode: LayoutMode, coverPage: boolean): number[][] {
  const rows: number[][] = []
  if (mode !== 'spread') {
    for (let i = 0; i < pageCount; i++) rows.push([i])
    return rows
  }
  let i = 0
  if (coverPage && pageCount > 0) {
    rows.push([0])
    i = 1
  }
  for (; i < pageCount; i += 2) rows.push(i + 1 < pageCount ? [i, i + 1] : [i])
  return rows
}

/**
 * Lays out all pages. In 'single' mode every row is laid out too (so page
 * numbers map to positions); the viewer shows one row at a time.
 */
export function computeLayout(sizes: readonly PageSize[], options: LayoutOptions): DocLayout {
  const { zoom, rotation, gap, margin, mode, coverPage } = options
  const k = zoom * CSS_PX_PER_PT
  const disp = sizes.map((s) => {
    const d = displaySize(s, rotation)
    return { width: d.width * k, height: d.height * k }
  })
  const groups = groupRows(sizes.length, mode, coverPage)

  const rowWidths = groups.map((g) => {
    const w = g.reduce((sum, i) => sum + (disp[i]?.width ?? 0), 0) + gap * (g.length - 1)
    // A lone cover page in spread mode keeps the right-hand slot.
    return mode === 'spread' && g.length === 1 && g[0] === 0 && coverPage ? w * 2 + gap : w
  })
  const contentWidth = Math.max(0, ...rowWidths) + margin * 2

  const pages: PageBox[] = new Array<PageBox>(sizes.length)
  const rows: Row[] = []
  const rowOfPage: number[] = new Array<number>(sizes.length)
  let y = margin
  groups.forEach((g, r) => {
    const height = Math.max(...g.map((i) => disp[i]?.height ?? 0))
    const rowWidth = rowWidths[r] ?? 0
    let x = (contentWidth - rowWidth) / 2
    if (mode === 'spread' && coverPage && g.length === 1 && g[0] === 0) x += (rowWidth + gap) / 2
    for (const i of g) {
      const d = disp[i] ?? { width: 0, height: 0 }
      pages[i] = { index: i, x, y: y + (height - d.height) / 2, width: d.width, height: d.height }
      rowOfPage[i] = r
      x += d.width + gap
    }
    rows.push({ y, height, pages: g })
    y += height + gap
  })
  const height = rows.length > 0 ? y - gap + margin : margin * 2
  return { options, pages, rows, rowOfPage, width: contentWidth, height }
}

/** Index of the last row whose top is ≤ y (binary search). */
function rowAtY(layout: DocLayout, y: number): number {
  const { rows } = layout
  let lo = 0
  let hi = rows.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((rows[mid]?.y ?? 0) <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Pages intersecting [top - overscan, top + height + overscan]. Returns [] for an empty doc. */
export function visiblePages(
  layout: DocLayout,
  scrollTop: number,
  viewportHeight: number,
  overscan = 0
): number[] {
  if (layout.rows.length === 0) return []
  const top = scrollTop - overscan
  const bottom = scrollTop + viewportHeight + overscan
  const out: number[] = []
  for (let r = rowAtY(layout, top); r < layout.rows.length; r++) {
    const row = layout.rows[r]
    if (!row || row.y > bottom) break
    if (row.y + row.height >= top) out.push(...row.pages)
  }
  return out
}

/** The page whose row crosses the viewport's vertical centre (first page of a spread). */
export function currentPage(layout: DocLayout, scrollTop: number, viewportHeight: number): number {
  if (layout.rows.length === 0) return 0
  const centre = scrollTop + viewportHeight / 2
  let r = rowAtY(layout, centre)
  const row = layout.rows[r]
  // In the gap below a row, the next row is closer to being "current".
  if (row && centre > row.y + row.height && r + 1 < layout.rows.length) r++
  return layout.rows[r]?.pages[0] ?? 0
}

/** Zoom that fits the current row's width (fit width) or whole row (fit page) in the viewport. */
export function fitZoom(
  kind: 'width' | 'page',
  sizes: readonly PageSize[],
  options: LayoutOptions,
  viewport: Viewport,
  page: number
): number {
  const groups = groupRows(sizes.length, options.mode, options.coverPage)
  const group = groups.find((g) => g.includes(page)) ?? groups[0] ?? []
  if (group.length === 0) return options.zoom
  const disp = group.map((i) => displaySize(sizes[i] ?? { width: 612, height: 792 }, options.rotation))
  const coverAlone = options.mode === 'spread' && options.coverPage && group.length === 1 && group[0] === 0
  const ptWidth = disp.reduce((s, d) => s + d.width, 0) * (coverAlone ? 2 : 1)
  const ptHeight = Math.max(...disp.map((d) => d.height))
  const gaps = options.gap * (coverAlone ? 1 : group.length - 1)
  const availW = viewport.width - options.margin * 2 - gaps
  const availH = viewport.height - options.margin * 2
  const zw = availW / (ptWidth * CSS_PX_PER_PT)
  const zh = availH / (ptHeight * CSS_PX_PER_PT)
  return clampZoom(kind === 'width' ? zw : Math.min(zw, zh))
}

export function nextZoomStep(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > zoom + 1e-6) ?? ZOOM_MAX
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-6) ?? ZOOM_MIN
}

/**
 * New scroll position after a zoom so the content point under `anchor`
 * (viewport coords) stays under it. Anchors to the page under the cursor
 * (page-relative fractions survive re-centering); between pages it falls
 * back to proportional scaling.
 */
export function anchoredScroll(
  before: DocLayout,
  after: DocLayout,
  scroll: Scroll,
  anchor: { x: number; y: number }
): Scroll {
  const cx = scroll.left + anchor.x
  const cy = scroll.top + anchor.y
  const hit = before.pages.find((p) => cx >= p.x && cx <= p.x + p.width && cy >= p.y && cy <= p.y + p.height)
  let nx: number
  let ny: number
  const target = hit ? after.pages[hit.index] : undefined
  if (hit && target) {
    nx = target.x + ((cx - hit.x) / hit.width) * target.width
    ny = target.y + ((cy - hit.y) / hit.height) * target.height
  } else {
    const ratio = after.options.zoom / before.options.zoom
    const r = rowAtY(before, cy)
    const row = before.rows[r]
    const newRow = after.rows[r]
    nx = before.width > 0 ? (cx / before.width) * after.width : cx * ratio
    if (row && newRow) {
      const below = cy - (row.y + row.height)
      // Inside the row band (beside a page) scale; in the gap below it, gaps
      // don't scale with zoom, so keep the pixel offset from the row's bottom.
      ny = below > 0 ? newRow.y + newRow.height + below : newRow.y + (cy - row.y) * ratio
    } else {
      ny = cy * ratio
    }
  }
  return { left: nx - anchor.x, top: ny - anchor.y }
}

/**
 * Scroll position that puts a point of a page (MuPDF page space, pt) at the
 * top of the viewport, or the page's top when no point is given.
 * `pageSize` is the page's unrotated size (as from the engine).
 */
export function scrollToPagePoint(
  layout: DocLayout,
  page: number,
  pageSize: PageSize,
  point: { x: number | null; y: number | null } | null,
  viewport: Viewport
): Scroll {
  const box = layout.pages[page]
  if (!box) return { left: 0, top: 0 }
  const { zoom, rotation, gap } = layout.options
  let top = box.y - gap / 2
  // Centre the target page (rows are centred in the content, which can be
  // much wider than this page when the document has a very wide page).
  let left = box.x + box.width / 2 - viewport.width / 2
  if (point && (point.x !== null || point.y !== null)) {
    const view: PageView = {
      pageBounds: [0, 0, pageSize.width, pageSize.height],
      scale: zoom * CSS_PX_PER_PT,
      rotation
    }
    const [px, py] = pageToPixel([point.x ?? 0, point.y ?? 0], view)
    // With the view rotated a quarter turn, the page's x runs vertically on screen.
    const vertical = rotation === 90 || rotation === 270 ? point.x : point.y
    const horizontal = rotation === 90 || rotation === 270 ? point.y : point.x
    if (vertical !== null) top = box.y + py
    if (horizontal !== null && box.x + px > left + viewport.width) left = box.x + px - 16
  }
  return {
    left: Math.max(0, Math.min(left, layout.width - viewport.width)),
    top: Math.max(0, Math.min(top, layout.height - viewport.height))
  }
}

/**
 * Single-page mode: only the row containing `page` is shown, laid out as if
 * it were the whole document. Other pages are parked far off-screen so hit
 * tests and visibility ignore them, but keep their indices.
 */
export function singleRowLayout(full: DocLayout, page: number): DocLayout {
  const r = full.rowOfPage[page] ?? 0
  const row = full.rows[r]
  if (!row) return full
  const { margin } = full.options
  const dy = row.y - margin
  const inRow = new Set(row.pages)
  const pages = full.pages.map((p) => (inRow.has(p.index) ? { ...p, y: p.y - dy } : { ...p, y: -1e9 }))
  return {
    options: full.options,
    pages,
    rows: [{ y: margin, height: row.height, pages: row.pages }],
    rowOfPage: full.rowOfPage.map((rr) => (rr === r ? 0 : -1)),
    width: full.width,
    height: row.height + margin * 2
  }
}
