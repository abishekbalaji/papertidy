import type { PageBox, Scroll, Viewport } from './core/layout'
import { renderScale, needsTiles, visibleTiles } from './core/jobs'
import type { RenderCache } from './core/render-cache'
import type { ViewRotation } from '@shared/engine-types'

export interface FrameInput {
  readonly docId: string
  readonly versionOf: (page: number) => number
  readonly pages: readonly PageBox[]
  readonly visible: readonly number[]
  readonly scroll: Scroll
  readonly viewport: Viewport
  readonly dpr: number
  readonly zoom: number
  readonly rotation: ViewRotation
  readonly cache: RenderCache<ImageBitmap>
  readonly background: string
  /** Night reading: invert page colours. */
  readonly invert: boolean
}

/** Device-pixel rect of a page box, snapped to whole device pixels so text stays crisp. */
export function deviceRect(box: PageBox, scroll: Scroll, dpr: number): [number, number, number, number] {
  return [
    Math.round((box.x - scroll.left) * dpr),
    Math.round((box.y - scroll.top) * dpr),
    Math.round(box.width * dpr),
    Math.round(box.height * dpr)
  ]
}

/** Paints the visible pages onto the viewport canvas from cached bitmaps. */
export function drawFrame(ctx: CanvasRenderingContext2D, f: FrameInput): void {
  const { dpr, cache } = f
  const cw = Math.round(f.viewport.width * dpr)
  const ch = Math.round(f.viewport.height * dpr)
  ctx.save()
  ctx.fillStyle = f.background
  ctx.fillRect(0, 0, cw, ch)
  const scale = renderScale(f.zoom, dpr)

  for (const index of f.visible) {
    const box = f.pages[index]
    if (!box) continue
    const [x, y, w, h] = deviceRect(box, f.scroll, dpr)

    // Paper with a soft shadow, so unrendered pages still read as pages.
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.25)'
    ctx.shadowBlur = 6 * dpr
    ctx.shadowOffsetY = 1 * dpr
    ctx.fillStyle = f.invert ? '#111' : '#fff'
    ctx.fillRect(x, y, w, h)
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    if (f.invert) ctx.filter = 'invert(1) hue-rotate(180deg)'
    const pageKey = { docId: f.docId, version: f.versionOf(index), page: index, rotation: f.rotation }
    const sharp = cache.get({ ...pageKey, scale })
    if (sharp) {
      ctx.drawImage(sharp, x, y, w, h)
    } else {
      // Anything cached for this page, stretched, until the sharp render lands;
      // right after an edit, the previous version of the page (same shape).
      const best = cache.bestFor(pageKey, scale) ?? cache.staleFor(pageKey, w / h)
      if (best) {
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(best.bitmap, x, y, w, h)
      }
      if (needsTiles(box, dpr)) {
        for (const tile of visibleTiles(box, f.scroll, f.viewport, dpr)) {
          const bm = cache.get({ ...pageKey, scale, tile })
          if (bm) ctx.drawImage(bm, x + tile[0], y + tile[1])
        }
      }
    }
    ctx.restore()
  }
  ctx.restore()
}
