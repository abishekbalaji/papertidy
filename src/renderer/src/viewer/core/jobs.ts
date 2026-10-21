import type { PixelRect, ViewRotation } from '@shared/engine-types'
import { CSS_PX_PER_PT, type DocLayout, type PageBox, type Scroll, type Viewport } from './layout'
import type { RenderJob } from './scheduler'

/** Pages larger than this (bitmap pixels) are rendered as tiles (D-011). */
export const TILE_THRESHOLD_PX = 16_000_000
export const TILE_SIZE = 1024

export const PRIORITY = {
  /** Something to show at all: a quick low-res pass for a visible page with nothing cached. */
  visibleLowRes: 0,
  visibleSharp: 1,
  prefetch: 2
} as const

/** Engine render scale for a page box: zoom → pt → CSS px → device px. */
export function renderScale(zoom: number, dpr: number): number {
  return zoom * CSS_PX_PER_PT * dpr
}

/** Low-res pass: a quarter of the target, never below 0.25 or above the target. */
export function lowResScale(target: number): number {
  return Math.min(target, Math.max(0.25, target / 4))
}

/**
 * A whole-page render scale for a tiled page's base layer: half the scale at
 * which the page would hit the tile threshold. `box` is CSS px at `zoom`.
 */
export function baseScaleUnderThreshold(box: PageBox, zoom: number): number {
  const k = zoom * CSS_PX_PER_PT
  const areaPt = (box.width / k) * (box.height / k)
  return Math.sqrt(TILE_THRESHOLD_PX / areaPt) * 0.5
}

export function needsTiles(box: PageBox, dpr: number): boolean {
  return box.width * dpr * box.height * dpr > TILE_THRESHOLD_PX
}

/**
 * Tiles (in bitmap pixels of the full render) that intersect the visible
 * part of a page, given the page box (CSS px, content coords) and scroll.
 */
export function visibleTiles(box: PageBox, scroll: Scroll, viewport: Viewport, dpr: number): PixelRect[] {
  const x0 = Math.max(0, (scroll.left - box.x) * dpr)
  const y0 = Math.max(0, (scroll.top - box.y) * dpr)
  const x1 = Math.min(box.width * dpr, (scroll.left + viewport.width - box.x) * dpr)
  const y1 = Math.min(box.height * dpr, (scroll.top + viewport.height - box.y) * dpr)
  if (x1 <= x0 || y1 <= y0) return []
  const tiles: PixelRect[] = []
  const fullW = Math.ceil(box.width * dpr)
  const fullH = Math.ceil(box.height * dpr)
  for (let ty = Math.floor(y0 / TILE_SIZE) * TILE_SIZE; ty < y1; ty += TILE_SIZE) {
    for (let tx = Math.floor(x0 / TILE_SIZE) * TILE_SIZE; tx < x1; tx += TILE_SIZE) {
      tiles.push([tx, ty, Math.min(tx + TILE_SIZE, fullW), Math.min(ty + TILE_SIZE, fullH)])
    }
  }
  return tiles
}

export interface JobInputs {
  readonly docId: string
  /** Content version of each page (M4: pages change independently). */
  readonly versionOf: (page: number) => number
  readonly layout: DocLayout
  readonly scroll: Scroll
  readonly viewport: Viewport
  readonly dpr: number
  readonly visible: readonly number[]
  readonly prefetch: readonly number[]
  /** True if any whole-page bitmap of this page is cached (at any scale). */
  readonly hasAnyBitmap: (page: number) => boolean
}

/** What to render now, in priority order. */
export function planJobs(input: JobInputs): RenderJob[] {
  const { docId, versionOf, layout, dpr, scroll, viewport } = input
  const rotation: ViewRotation = layout.options.rotation
  const scale = renderScale(layout.options.zoom, dpr)
  const jobs: RenderJob[] = []
  const base = (page: number, s: number, priority: number, tile?: PixelRect): RenderJob => ({
    docId,
    version: versionOf(page),
    page,
    scale: s,
    rotation,
    priority,
    ...(tile ? { tile } : {})
  })

  for (const page of input.visible) {
    const box = layout.pages[page]
    if (!box) continue
    const tiled = needsTiles(box, dpr)
    if (!input.hasAnyBitmap(page) || tiled) {
      // A tiled page always keeps a whole-page low-res base underneath its tiles.
      const low = tiled
        ? Math.min(lowResScale(scale), baseScaleUnderThreshold(box, layout.options.zoom))
        : lowResScale(scale)
      if (low < scale) jobs.push(base(page, low, PRIORITY.visibleLowRes))
    }
    if (tiled) {
      for (const t of visibleTiles(box, scroll, viewport, dpr))
        jobs.push(base(page, scale, PRIORITY.visibleSharp, t))
    } else {
      jobs.push(base(page, scale, PRIORITY.visibleSharp))
    }
  }
  for (const page of input.prefetch) {
    const box = layout.pages[page]
    if (!box || needsTiles(box, dpr)) continue
    jobs.push(base(page, scale, PRIORITY.prefetch))
  }
  return jobs
}
