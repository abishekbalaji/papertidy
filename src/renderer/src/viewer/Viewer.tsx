import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { planJobs, renderScale } from './core/jobs'
import {
  anchoredScroll,
  computeLayout,
  currentPage,
  fitZoom,
  scrollToPagePoint,
  singleRowLayout,
  visiblePages,
  type DocLayout,
  type Viewport
} from './core/layout'
import { drawFrame } from './draw'
import type { RenderService } from './render-service'
import { useViews, views } from './view-store'
import { registerViewerDebug } from './viewer-debug'

/** Document version for cache keys; bumps on edits from M3 on. */
const VERSION = 1

function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => window.devicePixelRatio)
  useEffect(() => {
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`)
    const onChange = (): void => {
      setDpr(window.devicePixelRatio)
    }
    mq.addEventListener('change', onChange)
    return () => {
      mq.removeEventListener('change', onChange)
    }
  }, [dpr])
  return dpr
}

interface Props {
  readonly docId: string
  readonly render: RenderService
  readonly invert: boolean
}

/**
 * Continuous / single / spread page viewer. One viewport-sized canvas is
 * repainted each frame from cached bitmaps (crisp at any devicePixelRatio,
 * tiles at high zoom); a transparent content div provides the scrollbars and
 * hosts per-page overlays.
 */
export function Viewer({ docId, render, invert }: Props): React.JSX.Element | null {
  const view = useViews((s) => s.views[docId])
  const scrollRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Layering: wrapper (background) < canvas (pages) < scroller (transparent; overlays, scrollbars).
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<Viewport>({ width: 0, height: 0 })
  const dpr = useDevicePixelRatio()
  const [visible, setVisible] = useState<readonly number[]>([])
  const [, setSlowTick] = useState(0)

  const sizes = view?.sizes
  const layoutOptions = view?.layout
  const fullLayout = useMemo(
    () => (sizes && layoutOptions ? computeLayout(sizes, layoutOptions) : null),
    [sizes, layoutOptions]
  )
  const singlePage = view?.layout.mode === 'single' ? view.page : -1
  const layout = useMemo(
    () => (fullLayout && singlePage >= 0 ? singleRowLayout(fullLayout, singlePage) : fullLayout),
    [fullLayout, singlePage]
  )

  // Latest values for the rAF frame callback.
  const latest = useRef({ layout, viewport, dpr, view, invert })
  useLayoutEffect(() => {
    latest.current = { layout, viewport, dpr, view, invert }
  })

  const frameRequested = useRef(false)
  const frame = useCallback(() => {
    frameRequested.current = false
    const { layout: l, viewport: vp, dpr: d, view: v, invert: inv } = latest.current
    const el = scrollRef.current
    const canvas = canvasRef.current
    if (!l || !v || !el || !canvas || vp.width === 0) return
    const scroll = { left: el.scrollLeft, top: el.scrollTop }
    const vis = visiblePages(l, scroll.top, vp.height)
    const around = visiblePages(l, scroll.top, vp.height, vp.height)
    const prefetch = around.filter((p) => !vis.includes(p))

    render.scheduler.setWanted(
      docId,
      planJobs({
        docId,
        version: VERSION,
        layout: l,
        scroll,
        viewport: vp,
        dpr: d,
        visible: vis,
        prefetch,
        hasAnyBitmap: (page) =>
          render.cache.bestFor({ docId, version: VERSION, page, rotation: l.options.rotation }, Infinity) !==
          undefined
      })
    )

    const ctx = canvas.getContext('2d')
    if (ctx) {
      drawFrame(ctx, {
        docId,
        version: VERSION,
        pages: l.pages,
        visible: vis,
        scroll,
        viewport: vp,
        dpr: d,
        zoom: l.options.zoom,
        rotation: l.options.rotation,
        cache: render.cache,
        background: wrapperRef.current ? getComputedStyle(wrapperRef.current).backgroundColor : '#f4f4f4',
        invert: inv
      })
    }

    setVisible((prev) => (prev.length === vis.length && prev.every((p, i) => p === vis[i]) ? prev : vis))
    if (v.layout.mode !== 'single') {
      const cur = currentPage(l, scroll.top, vp.height)
      if (cur !== v.page) views.patch(docId, { page: cur })
    }
  }, [docId, render])

  const requestFrame = useCallback(() => {
    if (frameRequested.current) return
    frameRequested.current = true
    requestAnimationFrame(frame)
  }, [frame])

  // Viewport size (client area, excluding scrollbars).
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setViewport({ width: el.clientWidth, height: el.clientHeight })
    })
    ro.observe(el)
    setViewport({ width: el.clientWidth, height: el.clientHeight })
    return () => {
      ro.disconnect()
    }
  }, [])

  // Fit modes follow the viewport.
  useEffect(() => {
    if (!view || view.zoomMode === 'custom' || viewport.width === 0) return
    const z = fitZoom(
      view.zoomMode === 'fit-width' ? 'width' : 'page',
      view.sizes,
      view.layout,
      viewport,
      view.page
    )
    if (Math.abs(z - view.layout.zoom) > 1e-4) views.patchLayout(docId, { zoom: z })
  }, [docId, view, viewport])

  // Canvas backing store matches the viewport in device pixels.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = Math.round(viewport.width * dpr)
    canvas.height = Math.round(viewport.height * dpr)
    canvas.style.width = `${canvas.width / dpr}px`
    canvas.style.height = `${canvas.height / dpr}px`
    requestFrame()
  }, [viewport, dpr, requestFrame])

  // Zoom changes keep the point under the anchor (cursor, or the viewport
  // centre) fixed. Mode/rotation changes are followed by a jump instead.
  const prevLayout = useRef<DocLayout | null>(null)
  const zoomAnchor = useRef<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const prev = prevLayout.current
    prevLayout.current = layout
    const el = scrollRef.current
    if (!prev || !layout || !el || prev.options.zoom === layout.options.zoom) return
    if (prev.options.rotation !== layout.options.rotation || prev.options.mode !== layout.options.mode) return
    const anchor = zoomAnchor.current ?? { x: viewport.width / 2, y: viewport.height / 2 }
    zoomAnchor.current = null
    const next = anchoredScroll(prev, layout, { left: el.scrollLeft, top: el.scrollTop }, anchor)
    el.scrollTo({ left: next.left, top: next.top })
  }, [layout, viewport])

  // Jumps (navigation, links, outline, restored position).
  const lastJump = useRef(0)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const jump = view?.jump
    if (!el || !layout || !view || !jump || jump.seq === lastJump.current || viewport.height === 0) return
    lastJump.current = jump.seq
    const size = view.sizes[jump.page]
    if (!size) return
    const target = scrollToPagePoint(layout, jump.page, size, { x: jump.x, y: jump.y }, viewport)
    el.scrollTo({ left: target.left, top: view.layout.mode === 'single' && jump.y === null ? 0 : target.top })
    requestFrame()
  }, [layout, view, viewport, requestFrame])

  // Redraw when layout changes or renders land for this document.
  useEffect(() => {
    requestFrame()
  }, [layout, invert, requestFrame])
  useEffect(
    () =>
      render.on((e) => {
        if ('docId' in e && e.docId === docId) {
          if (e.type === 'slow' || e.type === 'slow-allowed') setSlowTick((n) => n + 1)
          requestFrame()
        } else if ('key' in e && e.key.docId === docId) {
          requestFrame()
        }
      }),
    [docId, render, requestFrame]
  )

  useEffect(
    () =>
      registerViewerDebug(docId, () => {
        const el = scrollRef.current
        const { layout: l, viewport: vp, dpr: d, view: v } = latest.current
        return {
          page: v?.page ?? 0,
          zoom: l?.options.zoom ?? 1,
          mode: v?.layout.mode ?? 'continuous',
          rotation: l?.options.rotation ?? 0,
          scrollTop: el?.scrollTop ?? 0,
          scrollLeft: el?.scrollLeft ?? 0,
          viewport: vp,
          dpr: d,
          contentHeight: l?.height ?? 0,
          visible: l ? visiblePages(l, el?.scrollTop ?? 0, vp.height) : [],
          pageBoxes: l ? l.pages.slice(0, 5) : [],
          cache: render.cache.stats(),
          sharp: (l ? visiblePages(l, el?.scrollTop ?? 0, vp.height) : []).map((page) => {
            const box = l?.pages[page]
            const bm = l
              ? render.cache.get({
                  docId,
                  version: VERSION,
                  page,
                  rotation: l.options.rotation,
                  scale: renderScale(l.options.zoom, d)
                })
              : undefined
            return {
              page,
              boxWidth: Math.round((box?.width ?? 0) * d),
              boxHeight: Math.round((box?.height ?? 0) * d),
              bitmap: bm ? { width: bm.width, height: bm.height } : null
            }
          })
        }
      }),
    [docId, render]
  )

  if (!view || !layout) return null
  return (
    <div ref={wrapperRef} className="relative min-h-0 flex-1 bg-muted">
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute top-0 left-0"
        data-testid="viewer-canvas"
      />
      <div
        ref={scrollRef}
        data-testid="viewer-scroll"
        tabIndex={0}
        className="absolute inset-0 z-10 overflow-auto outline-none"
        onScroll={requestFrame}
      >
        <div style={{ width: layout.width, height: layout.height, position: 'relative' }}>
          {visible.map((i) => (
            <PageSlot key={i} index={i} layout={layout} docId={docId} render={render} />
          ))}
        </div>
      </div>
    </div>
  )
}

function PageSlot({
  index,
  layout,
  docId,
  render
}: {
  index: number
  layout: DocLayout
  docId: string
  render: RenderService
}): React.JSX.Element | null {
  const box = layout.pages[index]
  if (!box) return null
  const slow = render.scheduler.isSlow(docId, index)
  return (
    <div
      data-testid="page-slot"
      data-page={index}
      aria-label={`Page ${index + 1}`}
      style={{ position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      {slow && (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-neutral-600">
          <p>This page is slow to render.</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              render.scheduler.allowSlowPage(docId, index)
            }}
          >
            Render anyway
          </Button>
        </div>
      )}
    </div>
  )
}
