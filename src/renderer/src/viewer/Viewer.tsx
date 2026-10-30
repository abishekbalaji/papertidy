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
import type { PageSize } from '@shared/engine-types'
import { drawFrame } from './draw'
import { LinkLayer } from './LinkLayer'
import { ContentLayer } from './content/ContentLayer'
import { FormLayer } from './forms/FormLayer'
import { peekPageText, selection } from './selection/selection'
import { SelectionOverlay } from './selection/SelectionOverlay'
import { NoTextHint } from './selection/NoTextHint'
import { SearchHighlights } from './search/SearchHighlights'
import { RedactPreviewLayer } from './redact/RedactPreviewLayer'
import { AnnotationLayer } from './annotations/AnnotationLayer'
import { useAnnotationPointer } from './annotations/useAnnotationPointer'
import { useDrawingTools } from './annotations/useDrawingTools'
import { useCropTool } from './organizer/crop-tool'
import { useFieldTool } from './forms/designer'
import { useCertSignTool } from './certsign/cert-sign'
import { useRedactTools } from './redact/useRedactTools'
import { DraftLayer } from './annotations/DraftLayer'
import type { CommandBus } from '../state/commands'
import { useTextSelection } from './selection/useTextSelection'
import type { RenderService } from './render-service'
import { useUi } from './ui-store'
import { pageVersion, takeZoomAnchor, useViews, views } from './view-store'
import { navigation } from './view-actions'
import {
  registerCharLocator,
  registerRevealer,
  registerViewerDebug,
  registerViewerLocation
} from './viewer-debug'
import { pageRectToPixels, pageToPixel, quadBounds } from '@shared/geometry'
import { CSS_PX_PER_PT } from './core/layout'

/** Sharp renders wait until a zoom gesture has paused this long. */
const GESTURE_IDLE_MS = 150
/** One mouse-wheel notch (100 px) zooms by about 22 %. */
const WHEEL_ZOOM_SPEED = 0.0025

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
  readonly commands: CommandBus
  readonly invert: boolean
}

/**
 * Continuous / single / spread page viewer. One viewport-sized canvas is
 * repainted each frame from cached bitmaps (crisp at any devicePixelRatio,
 * tiles at high zoom); a transparent content div provides the scrollbars and
 * hosts per-page overlays.
 */
export function Viewer({ docId, render, commands, invert }: Props): React.JSX.Element | null {
  const view = useViews((s) => s.views[docId])
  // The canvas paints the theme's background, so repaint on theme change.
  const dark = useUi((s) => s.dark)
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
  /** Scroll position set by the last jump; while unchanged, the jump's page stays current. */
  const jumpHold = useRef<{ left: number; top: number } | null>(null)
  const gestureUntil = useRef(0)
  const frame = useCallback(
    function frameFn(): void {
      frameRequested.current = false
      const { layout: l, viewport: vp, dpr: d, view: v, invert: inv } = latest.current
      const el = scrollRef.current
      const canvas = canvasRef.current
      if (!l || !v || !el || !canvas || vp.width === 0) return
      const scroll = { left: el.scrollLeft, top: el.scrollTop }
      const vis = visiblePages(l, scroll.top, vp.height)
      const around = visiblePages(l, scroll.top, vp.height, vp.height)
      const prefetch = around.filter((p) => !vis.includes(p))

      // During a pinch/Ctrl+wheel gesture, show stretched bitmaps only; ask for
      // sharp renders once the gesture has been idle for GESTURE_IDLE_MS.
      const settleIn = gestureUntil.current - performance.now()
      if (settleIn > 0) {
        window.setTimeout(() => {
          if (frameRequested.current) return
          frameRequested.current = true
          requestAnimationFrame(frameFn)
        }, settleIn + 1)
      } else
        render.scheduler.setWanted(
          docId,
          planJobs({
            docId,
            versionOf: (page) => pageVersion(v, page),
            layout: l,
            scroll,
            viewport: vp,
            dpr: d,
            visible: vis,
            prefetch,
            hasAnyBitmap: (page) =>
              render.cache.bestFor(
                { docId, version: pageVersion(v, page), page, rotation: l.options.rotation },
                Infinity
              ) !== undefined
          })
        )

      const ctx = canvas.getContext('2d')
      if (ctx) {
        drawFrame(ctx, {
          docId,
          versionOf: (page) => pageVersion(v, page),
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
      // After a jump the target page stays current until the reader scrolls,
      // even when the view can't put it at the top (near the end).
      const held = jumpHold.current
      const holding =
        held !== null && Math.abs(held.top - scroll.top) < 1 && Math.abs(held.left - scroll.left) < 1
      if (!holding) jumpHold.current = null
      if (v.layout.mode !== 'single' && !holding) {
        const cur = currentPage(l, scroll.top, vp.height)
        if (cur !== v.page) views.patch(docId, { page: cur })
      }
    },
    [docId, render]
  )

  const requestFrame = useCallback(() => {
    if (frameRequested.current) return
    frameRequested.current = true
    requestAnimationFrame(frame)
  }, [frame])

  // Ctrl+wheel and trackpad pinch (Chromium reports pinch as Ctrl+wheel):
  // zoom around the cursor. Needs a non-passive listener to stop page zoom.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const v = views.get(docId)
      if (!v) return
      const rect = el.getBoundingClientRect()
      const pixels = e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY
      views.setZoom(docId, v.layout.zoom * Math.exp(-pixels * WHEEL_ZOOM_SPEED), {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      })
      gestureUntil.current = performance.now() + GESTURE_IDLE_MS
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [docId])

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

  // Fit modes refit when chosen, on resize, and on layout/rotation changes.
  // Scrolling must not change the zoom (mixed page sizes would make it jump),
  // so the current page only matters in single-page mode, where it's the page shown.
  const zoomMode = view?.zoomMode
  const fitPage = view?.layout.mode === 'single' ? view.page : -1
  const layoutMode = view?.layout.mode
  const coverPage = view?.layout.coverPage
  const rotation = view?.layout.rotation
  useEffect(() => {
    const v = latest.current.view
    if (!v || !sizes || zoomMode === undefined || zoomMode === 'custom' || viewport.width === 0) return
    const z = fitZoom(
      zoomMode === 'fit-width' ? 'width' : 'page',
      sizes,
      v.layout,
      viewport,
      fitPage >= 0 ? fitPage : v.page
    )
    if (Math.abs(z - v.layout.zoom) > 1e-4) views.patchLayout(docId, { zoom: z })
  }, [docId, sizes, zoomMode, viewport, fitPage, layoutMode, coverPage, rotation])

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
  // Scroll position as of the last scroll event. When a zoom-out shrinks the
  // content, the browser clamps scrollLeft/Top during the DOM update, before
  // the effect below runs, so anchoring must start from this instead.
  const lastScroll = useRef({ left: 0, top: 0 })
  useLayoutEffect(() => {
    const prev = prevLayout.current
    prevLayout.current = layout
    const el = scrollRef.current
    if (!prev || !layout || !el || prev.options.zoom === layout.options.zoom) return
    if (prev.options.rotation !== layout.options.rotation || prev.options.mode !== layout.options.mode) return
    const anchor = takeZoomAnchor(docId) ?? { x: viewport.width / 2, y: viewport.height / 2 }
    const next = anchoredScroll(prev, layout, lastScroll.current, anchor)
    el.scrollTo({ left: next.left, top: next.top })
    // scrollTo is applied synchronously; its scroll event only arrives next frame.
    lastScroll.current = { left: el.scrollLeft, top: el.scrollTop }
  }, [docId, layout, viewport])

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
    const box = layout.pages[jump.page]
    let top = view.layout.mode === 'single' && jump.y === null ? 0 : target.top
    if (jump.fraction !== null && box) top = box.y + jump.fraction * box.height
    el.scrollTo({ left: target.left, top })
    // scrollTo is applied synchronously; its scroll event only arrives next frame.
    lastScroll.current = { left: el.scrollLeft, top: el.scrollTop }
    jumpHold.current = { left: el.scrollLeft, top: el.scrollTop }
    requestFrame()
  }, [layout, view, viewport, requestFrame])

  // Redraw when layout changes or renders land for this document.
  useEffect(() => {
    requestFrame()
  }, [layout, invert, dark, requestFrame])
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

  // Text selection with the pointer (M2).
  const selectionLive = useCallback(
    () => ({ layout: latest.current.layout, sizes: latest.current.view?.sizes ?? [] }),
    []
  )
  useTextSelection(scrollRef, docId, render, selectionLive)
  // Annotations (M4): clicks on them select them instead of text.
  useAnnotationPointer(scrollRef, docId, selectionLive, render, commands)
  useDrawingTools(scrollRef, docId, selectionLive, commands)
  useCropTool(scrollRef, docId, selectionLive)
  useFieldTool(scrollRef, docId, selectionLive, commands)
  useCertSignTool(scrollRef, docId, selectionLive)
  useRedactTools(scrollRef, docId, selectionLive, render, commands)

  // Test support: where a character is on screen.
  useEffect(
    () =>
      registerCharLocator(docId, (page, line, char, edge) => {
        const el = scrollRef.current
        const { layout: l, view: v } = latest.current
        const text = peekPageText(docId, page)?.lines[line]
        const box = l?.pages[page]
        const size = v?.sizes[page]
        if (!el || !l || !text || !box || !size) return null
        const q = text.quads.slice(char * 8, char * 8 + 8)
        const t = edge === 'start' ? 0.15 : edge === 'end' ? 0.85 : 0.5
        // Along the top edge (ul→ur) at t, then halfway down the glyph.
        const px = (q[0] ?? 0) + ((q[2] ?? 0) - (q[0] ?? 0)) * t + ((q[4] ?? 0) - (q[0] ?? 0)) * 0.5
        const py = (q[1] ?? 0) + ((q[3] ?? 0) - (q[1] ?? 0)) * t + ((q[5] ?? 0) - (q[1] ?? 0)) * 0.5
        const view = {
          pageBounds: [0, 0, size.width, size.height] as const,
          scale: l.options.zoom * CSS_PX_PER_PT,
          rotation: l.options.rotation
        }
        const [cx, cy] = pageToPixel([px, py], view)
        const r = el.getBoundingClientRect()
        return { x: r.left + box.x + cx - el.scrollLeft, y: r.top + box.y + cy - el.scrollTop }
      }),
    [docId]
  )

  // Search results: scroll a match into view only if it isn't already visible,
  // placing it a third of the way down (and centring it sideways if needed).
  useEffect(
    () =>
      registerRevealer(docId, (page, quad) => {
        const el = scrollRef.current
        const { layout: l, view: v, viewport: vp } = latest.current
        const box = l?.pages[page]
        const size = v?.sizes[page]
        if (!el || !l || !v || !box || !size) return
        if (l.options.mode === 'single' && v.page !== page) views.jumpTo(docId, page)
        const pageView = {
          pageBounds: [0, 0, size.width, size.height] as const,
          scale: l.options.zoom * CSS_PX_PER_PT,
          rotation: l.options.rotation
        }
        const r = pageRectToPixels(
          quadBounds([
            quad[0] ?? 0,
            quad[1] ?? 0,
            quad[2] ?? 0,
            quad[3] ?? 0,
            quad[4] ?? 0,
            quad[5] ?? 0,
            quad[6] ?? 0,
            quad[7] ?? 0
          ]),
          pageView
        )
        const left = box.x + r[0]
        const right = box.x + r[2]
        const top =
          (l.options.mode === 'single' ? (singleRowLayout(l, page).pages[page]?.y ?? box.y) : box.y) + r[1]
        const bottom = top + (r[3] - r[1])
        const visible =
          top >= el.scrollTop &&
          bottom <= el.scrollTop + vp.height &&
          left >= el.scrollLeft &&
          right <= el.scrollLeft + vp.width
        if (visible) return
        const nextTop =
          top < el.scrollTop || bottom > el.scrollTop + vp.height ? top - vp.height / 3 : el.scrollTop
        const nextLeft =
          left < el.scrollLeft || right > el.scrollLeft + vp.width
            ? (left + right) / 2 - vp.width / 2
            : el.scrollLeft
        el.scrollTo({ left: Math.max(0, nextLeft), top: Math.max(0, nextTop) })
        lastScroll.current = { left: el.scrollLeft, top: el.scrollTop }
        views.patch(docId, { page })
        jumpHold.current = { left: el.scrollLeft, top: el.scrollTop }
        requestFrame()
      }),
    [docId, requestFrame]
  )

  // Where we are, for back/forward history.
  useEffect(
    () =>
      registerViewerLocation(docId, () => {
        const el = scrollRef.current
        const { layout: l, viewport: vp, view: v } = latest.current
        if (!el || !l || !v) return { page: v?.page ?? 0, fraction: 0 }
        const page = v.layout.mode === 'single' ? v.page : currentPage(l, el.scrollTop, vp.height)
        const box = l.pages[page]
        const fraction = box ? Math.min(1, Math.max(0, (el.scrollTop - box.y) / box.height)) : 0
        return { page, fraction }
      }),
    [docId]
  )

  // Single-page mode: scrolling past the end of a page turns the page.
  const lastTurn = useRef(0)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      const v = views.get(docId)
      if (e.ctrlKey || v?.layout.mode !== 'single' || performance.now() - lastTurn.current < 350) return
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      const atTop = el.scrollTop <= 1
      if (e.deltaY > 0 && atBottom && v.page < v.sizes.length - 1) {
        lastTurn.current = performance.now()
        views.jumpTo(docId, v.page + 1)
      } else if (e.deltaY < 0 && atTop && v.page > 0) {
        lastTurn.current = performance.now()
        views.jumpTo(docId, v.page - 1, null, null, 1)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [docId])

  // Focus the page area so the keyboard works right away.
  useEffect(() => {
    scrollRef.current?.focus({ preventScroll: true })
  }, [docId])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const v = views.get(docId)
      const el = scrollRef.current
      if (!v || !el || e.altKey || e.metaKey) return
      const last = v.sizes.length - 1
      const single = v.layout.mode === 'single'
      const turn = (delta: 1 | -1): void => {
        e.preventDefault()
        views.jumpTo(docId, v.page + delta, null, null, delta < 0 && single ? 1 : null)
      }
      switch (e.key) {
        case 'Escape':
          selection.clear()
          break
        case 'Home':
          e.preventDefault()
          navigation.goTo(docId, 0)
          break
        case 'End':
          e.preventDefault()
          navigation.goTo(docId, last)
          break
        case 'PageDown':
        case ' ':
          if (e.key === ' ' && e.shiftKey) {
            if (single && el.scrollTop <= 1 && v.page > 0) turn(-1)
          } else if (single && el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && v.page < last) {
            turn(1)
          }
          break
        case 'PageUp':
          if (single && el.scrollTop <= 1 && v.page > 0) turn(-1)
          break
        case 'ArrowRight':
        case 'ArrowLeft':
          // With no horizontal scrolling to do, left/right turn pages (as in Acrobat).
          if (el.scrollWidth <= el.clientWidth + 1) {
            if (e.key === 'ArrowRight' && v.page < last) turn(1)
            if (e.key === 'ArrowLeft' && v.page > 0) turn(-1)
          }
          break
      }
    },
    [docId]
  )

  useEffect(
    () =>
      registerViewerDebug(docId, () => {
        const el = scrollRef.current
        const { layout: l, viewport: vp, dpr: d, view: v } = latest.current
        return {
          page: v?.page ?? 0,
          version: v?.version ?? 1,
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
          tilesCached: l
            ? render.cache.count(
                (k) =>
                  k.docId === docId &&
                  k.tile !== undefined &&
                  Math.abs(k.scale - renderScale(l.options.zoom, d)) < 1e-6
              )
            : 0,
          sharp: (l ? visiblePages(l, el?.scrollTop ?? 0, vp.height) : []).map((page) => {
            const box = l?.pages[page]
            const bm = l
              ? render.cache.get({
                  docId,
                  version: v ? pageVersion(v, page) : 1,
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
        role="region"
        className="absolute inset-0 z-10 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        onScroll={(e) => {
          lastScroll.current = { left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop }
          requestFrame()
        }}
        onKeyDown={onKeyDown}
        aria-label="Pages"
      >
        <div style={{ width: layout.width, height: layout.height, position: 'relative' }}>
          {visible.map((i) => (
            // Keyed by version: after an edit, overlays reload text and links.
            <PageSlot
              key={`${i}|${pageVersion(view, i)}`}
              version={pageVersion(view, i)}
              commands={commands}
              index={i}
              layout={layout}
              docId={docId}
              render={render}
              size={view.sizes[i]}
            />
          ))}
          {/* Form fields sit in their own slots, keyed by page only: re-creating them with the
              page (above) would drop the focus and keys typed meanwhile (M6). */}
          {/* Edit Content (M8): keyed by page too, so text being typed survives the page re-rendering. */}
          {visible.map((i) => (
            <ContentSlot
              key={`content-${i}`}
              index={i}
              version={pageVersion(view, i)}
              commands={commands}
              layout={layout}
              docId={docId}
              render={render}
              size={view.sizes[i]}
            />
          ))}
          {visible.map((i) => (
            <FormSlot
              key={`form-${i}`}
              index={i}
              version={pageVersion(view, i)}
              commands={commands}
              layout={layout}
              docId={docId}
              render={render}
              size={view.sizes[i]}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

/** A page's Edit Content layer (M8), over its page slot. */
function ContentSlot({
  index,
  layout,
  docId,
  render,
  size,
  version,
  commands
}: {
  index: number
  layout: DocLayout
  docId: string
  render: RenderService
  size: PageSize | undefined
  version: number
  commands: CommandBus
}): React.JSX.Element | null {
  const box = layout.pages[index]
  if (!box || !size || render.scheduler.isSlow(docId, index)) return null
  return (
    <div
      className="pointer-events-none"
      style={{ position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      <ContentLayer
        render={render}
        commands={commands}
        docId={docId}
        page={index}
        version={version}
        size={size}
        zoom={layout.options.zoom}
        rotation={layout.options.rotation}
      />
    </div>
  )
}

/** A page's form layer, over its page slot; clicks outside the fields go through to the page. */
function FormSlot({
  index,
  layout,
  docId,
  render,
  size,
  version,
  commands
}: {
  index: number
  layout: DocLayout
  docId: string
  render: RenderService
  size: PageSize | undefined
  version: number
  commands: CommandBus
}): React.JSX.Element | null {
  const box = layout.pages[index]
  if (!box || !size || render.scheduler.isSlow(docId, index)) return null
  return (
    <div
      className="pointer-events-none"
      style={{ position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      <FormLayer
        render={render}
        commands={commands}
        docId={docId}
        page={index}
        version={version}
        size={size}
        zoom={layout.options.zoom}
        rotation={layout.options.rotation}
      />
    </div>
  )
}

function PageSlot({
  index,
  layout,
  docId,
  render,
  size,
  version,
  commands
}: {
  index: number
  layout: DocLayout
  docId: string
  render: RenderService
  size: PageSize | undefined
  version: number
  commands: CommandBus
}): React.JSX.Element | null {
  const box = layout.pages[index]
  if (!box || !size) return null
  const slow = render.scheduler.isSlow(docId, index)
  return (
    <div
      data-testid="page-slot"
      data-page={index}
      role="group"
      aria-label={`Page ${index + 1}`}
      style={{ position: 'absolute', left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      {!slow && (
        <SelectionOverlay
          render={render}
          docId={docId}
          page={index}
          size={size}
          zoom={layout.options.zoom}
          rotation={layout.options.rotation}
        />
      )}
      {!slow && <NoTextHint render={render} docId={docId} page={index} />}
      {!slow && (
        <DraftLayer
          docId={docId}
          page={index}
          size={size}
          zoom={layout.options.zoom}
          rotation={layout.options.rotation}
        />
      )}
      {!slow && (
        <AnnotationLayer
          commands={commands}
          render={render}
          docId={docId}
          page={index}
          version={version}
          size={size}
          zoom={layout.options.zoom}
          rotation={layout.options.rotation}
        />
      )}
      {!slow && (
        <RedactPreviewLayer
          docId={docId}
          page={index}
          size={size}
          zoom={layout.options.zoom}
          rotation={layout.options.rotation}
        />
      )}
      {!slow && (
        <SearchHighlights
          docId={docId}
          page={index}
          size={size}
          zoom={layout.options.zoom}
          rotation={layout.options.rotation}
        />
      )}
      {!slow && (
        <LinkLayer
          render={render}
          docId={docId}
          page={index}
          size={size}
          zoom={layout.options.zoom}
          rotation={layout.options.rotation}
        />
      )}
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
