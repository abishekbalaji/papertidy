import type { PageSize } from '@shared/engine-types'
import { pixelToPage, type Point } from '@shared/geometry'
import { CSS_PX_PER_PT, visiblePages, type DocLayout } from './core/layout'

export interface Live {
  readonly layout: DocLayout | null
  readonly sizes: readonly PageSize[]
}

/**
 * The page under (or, if `nearest`, closest to) a client point in the
 * scroller, and the point in that page's page space.
 */
export function locate(
  el: HTMLElement,
  live: Live,
  cx: number,
  cy: number,
  nearest: boolean
): { page: number; pt: Point } | null {
  const { layout, sizes } = live
  if (!layout) return null
  const rect = el.getBoundingClientRect()
  const x = cx - rect.left + el.scrollLeft
  const y = cy - rect.top + el.scrollTop
  let best: { page: number; d: number } | null = null
  for (const page of visiblePages(layout, el.scrollTop, el.clientHeight, el.clientHeight)) {
    const b = layout.pages[page]
    if (!b) continue
    const dx = x < b.x ? b.x - x : x > b.x + b.width ? x - b.x - b.width : 0
    const dy = y < b.y ? b.y - y : y > b.y + b.height ? y - b.y - b.height : 0
    const d = dy * 4 + dx
    if (d === 0 || (nearest && (!best || d < best.d))) best = { page, d }
    if (d === 0) break
  }
  if (!best) return null
  const b = layout.pages[best.page]
  const size = sizes[best.page]
  if (!b || !size) return null
  const view = {
    pageBounds: [0, 0, size.width, size.height] as const,
    scale: layout.options.zoom * CSS_PX_PER_PT,
    rotation: layout.options.rotation
  }
  return { page: best.page, pt: pixelToPage([x - b.x, y - b.y], view) }
}

/** Page units per CSS pixel at the current zoom (for pointer tolerances). */
export function ptPerPx(layout: DocLayout): number {
  return 1 / (layout.options.zoom * CSS_PX_PER_PT)
}
