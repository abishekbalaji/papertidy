import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { displaySize } from './core/layout'
import type { RenderJob } from './core/scheduler'
import type { RenderService } from './render-service'
import type { CommandBus } from '../state/commands'
import { PagesContextMenu } from './context/menus'
import { navigation } from './view-actions'
import { useUi } from './ui-store'
import type { TabView } from './view-store'
import { pageVersion } from './view-store'
import { useLabels } from './labels-store'

const LABEL_H = 18
const GAP = 12
const PAD = 16
/** Between the page view's visible sharp renders (1) and its prefetch (2). */
const THUMB_PRIORITY = 1.5

interface Item {
  readonly page: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** Stacks thumbnails vertically at a fixed width. */
function layoutThumbs(
  sizes: TabView['sizes'],
  rotation: TabView['layout']['rotation'],
  width: number
): Item[] {
  const out: Item[] = []
  let top = PAD
  for (let page = 0; page < sizes.length; page++) {
    const d = displaySize(sizes[page] ?? { width: 612, height: 792 }, rotation)
    const height = Math.round((width * d.height) / d.width)
    out.push({ page, top, width, height })
    top += height + LABEL_H + GAP
  }
  return out
}

/** Thumbnail width snaps to 20 px steps so dragging the sidebar edge doesn't re-render every thumb. */
function thumbWidth(sidebarWidth: number): number {
  return Math.max(60, Math.floor((sidebarWidth - PAD * 2) / 20) * 20)
}

/** Lazy, virtualized page thumbnails. Click to jump; the current page is highlighted. */
export function Thumbnails({
  docId,
  view,
  render,
  commands,
  sidebarWidth
}: {
  docId: string
  view: TabView
  render: RenderService
  /** For the page actions in the right-click menu (M21). */
  commands: CommandBus
  sidebarWidth: number
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(0)
  const [tick, setTick] = useState(0)
  const dpr = window.devicePixelRatio
  const rotation = view.layout.rotation
  const tw = thumbWidth(sidebarWidth)
  const labels = useLabels((s) => {
    const l = s.byDoc[docId]
    return l?.custom ? l.labels : null
  })

  const items = useMemo<Item[]>(() => layoutThumbs(view.sizes, rotation, tw), [view.sizes, rotation, tw])
  const totalHeight = (items.at(-1)?.top ?? 0) + (items.at(-1)?.height ?? 0) + LABEL_H + PAD

  // Binary search for the first item whose bottom is below the viewport top.
  const visible = useMemo(() => {
    const top = scrollTop - 200
    const bottom = scrollTop + height + 200
    let lo = 0
    let hi = items.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const it = items[mid]
      if (it && it.top + it.height + LABEL_H < top) lo = mid + 1
      else hi = mid
    }
    const out: Item[] = []
    for (let i = lo; i < items.length; i++) {
      const it = items[i]
      if (!it || it.top > bottom) break
      out.push(it)
    }
    return out
  }, [items, scrollTop, height])

  const scaleFor = (page: number): number => {
    const size = view.sizes[page]
    return size ? (tw * dpr) / displaySize(size, rotation).width : 0.2
  }

  // Ask for the visible thumbnails (a separate scheduler client from the page view).
  useEffect(() => {
    const jobs: RenderJob[] = visible.map((it) => ({
      docId,
      version: pageVersion(view, it.page),
      page: it.page,
      scale: scaleFor(it.page),
      rotation,
      priority: THUMB_PRIORITY
    }))
    render.scheduler.setWanted(docId, jobs, 'thumbs')
    // scaleFor depends only on values already in the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [docId, render, visible, rotation, tw, dpr, view.baseVersion, view.pageVersions])
  useEffect(
    () => () => {
      render.scheduler.setWanted(docId, [], 'thumbs')
    },
    [docId, render]
  )

  useEffect(
    () =>
      render.on((e) => {
        if ('key' in e && e.key.docId === docId) setTick((n) => n + 1)
      }),
    [docId, render]
  )

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setHeight(el.clientHeight)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
    }
  }, [])

  // Keep the current page's thumbnail in view as the reader moves.
  useEffect(() => {
    const el = scrollRef.current
    const it = items[view.page]
    if (!el || !it) return
    if (it.top < el.scrollTop || it.top + it.height + LABEL_H > el.scrollTop + el.clientHeight) {
      el.scrollTo({ top: it.top - PAD })
    }
  }, [view.page, items])

  return (
    <div
      ref={scrollRef}
      data-testid="thumbnails"
      className="h-full overflow-y-auto"
      onScroll={(e) => {
        setScrollTop(e.currentTarget.scrollTop)
      }}
    >
      <PagesContextMenu docId={docId} commands={commands} testId="thumbnail-context-menu">
        <div style={{ height: totalHeight, position: 'relative' }}>
          {visible.map((it) => (
            <button
              key={it.page}
              type="button"
              data-testid="thumbnail"
              data-page={it.page}
              aria-label={`Page ${it.page + 1}`}
              aria-current={it.page === view.page ? 'page' : undefined}
              className="absolute flex flex-col items-center gap-1 outline-none"
              style={{ top: it.top, left: (sidebarWidth - it.width) / 2, width: it.width }}
              onClick={() => {
                navigation.goTo(docId, it.page)
              }}
            >
              <ThumbCanvas
                version={pageVersion(view, it.page)}
                render={render}
                docId={docId}
                page={it.page}
                rotation={rotation}
                scale={scaleFor(it.page)}
                width={it.width}
                height={it.height}
                tick={tick}
                current={it.page === view.page}
              />
              <span className="text-xs tabular-nums text-muted-foreground">
                {labels?.[it.page] ?? it.page + 1}
              </span>
            </button>
          ))}
        </div>
      </PagesContextMenu>
    </div>
  )
}

/** One page thumbnail drawn from the render cache (also used by the organizer, M5). */
export function ThumbCanvas(props: {
  render: RenderService
  docId: string
  version: number
  page: number
  rotation: TabView['layout']['rotation']
  scale: number
  width: number
  height: number
  tick: number
  current: boolean
}): React.JSX.Element {
  const { render, docId, version, page, rotation, scale, width, height, tick, current } = props
  const night = useUi((s) => s.night)
  const ref = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = window.devicePixelRatio
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const key = { docId, version, page, rotation }
    const bm = render.cache.get({ ...key, scale }) ?? render.cache.bestFor(key, scale)?.bitmap
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    if (bm) ctx.drawImage(bm, 0, 0, canvas.width, canvas.height)
    setDrawn(bm !== undefined)
  }, [render, docId, version, page, rotation, scale, width, height, tick])
  return (
    <canvas
      ref={ref}
      data-drawn={drawn}
      className={cn(
        'rounded-sm shadow-sm ring-offset-2 ring-offset-muted',
        current ? 'ring-2 ring-ring' : 'ring-1 ring-border',
        night && 'invert hue-rotate-180'
      )}
      style={{ width, height }}
    />
  )
}
