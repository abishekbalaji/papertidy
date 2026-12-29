import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { displaySize } from './core/layout'
import type { RenderJob } from './core/scheduler'
import type { RenderService } from './render-service'
import { ui, useUi } from './ui-store'
import { pageVersion, useViews, views } from './view-store'

/**
 * Full screen, one page per screen. Arrows / Space / Page keys / click to
 * move, Esc to leave; the viewer then lands on the last page shown.
 */
export function PresentationMode({ render }: { render: RenderService }): React.JSX.Element | null {
  const docId = useUi((s) => s.presenting)
  const view = useViews((s) => (docId ? s.views[docId] : undefined))
  const night = useUi((s) => s.night)
  const [page, setPage] = useState(() => (docId ? (views.get(docId)?.page ?? 0) : 0))
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [, setTick] = useState(0)

  const exit = useCallback(() => {
    if (docId) views.jumpTo(docId, page)
    ui.present(null)
  }, [docId, page])

  useEffect(() => {
    if (!docId) return
    void window.papertidy.window.setFullScreen(true)
    const onResize = (): void => {
      setSize({ w: window.innerWidth, h: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      void window.papertidy.window.setFullScreen(false)
    }
  }, [docId])

  const count = view?.sizes.length ?? 0
  const go = useCallback(
    (delta: number) => {
      setPage((p) => Math.min(Math.max(0, p + delta), Math.max(0, count - 1)))
    },
    [count]
  )

  useEffect(() => {
    if (!docId) return
    const onKey = (e: KeyboardEvent): void => {
      const next = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']
      const prev = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']
      if (e.key === 'Escape') exit()
      else if (next.includes(e.key) && !e.shiftKey) go(1)
      else if (prev.includes(e.key) || (e.key === ' ' && e.shiftKey)) go(-1)
      else if (e.key === 'Home') setPage(0)
      else if (e.key === 'End') setPage(count - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [docId, exit, go, count])

  // Fit the page to the screen, ask for it (and the next one) at that scale.
  const dpr = window.devicePixelRatio
  const pageSize = view?.sizes[page]
  const rotation = view?.layout.rotation ?? 0
  const disp = pageSize ? displaySize(pageSize, rotation) : { width: 612, height: 792 }
  const fit = Math.min(size.w / disp.width, size.h / disp.height)
  const scale = fit * dpr
  const version = view ? pageVersion(view, page) : 1
  const nextVersion = view ? pageVersion(view, page + 1) : 1
  useEffect(() => {
    if (!docId) return
    const jobs: RenderJob[] = [page, page + 1]
      .filter((p) => p < count)
      .map((p, i) => ({
        docId,
        version: i === 0 ? version : nextVersion,
        page: p,
        scale,
        rotation,
        priority: i === 0 ? 0 : 2
      }))
    render.scheduler.setWanted(docId, jobs, 'present')
    return () => {
      render.scheduler.setWanted(docId, [], 'present')
    }
  }, [docId, page, scale, rotation, count, render, version, nextVersion])

  useEffect(
    () =>
      render.on((e) => {
        if ('key' in e && e.key.docId === docId) setTick((n) => n + 1)
      }),
    [docId, render]
  )

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !docId) return
    canvas.width = Math.round(disp.width * fit * dpr)
    canvas.height = Math.round(disp.height * fit * dpr)
    ctx.fillStyle = night ? '#111' : '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const key = { docId, version, page, rotation }
    const bm = render.cache.get({ ...key, scale }) ?? render.cache.bestFor(key, scale)?.bitmap
    if (bm) {
      if (night) ctx.filter = 'invert(1) hue-rotate(180deg)'
      ctx.drawImage(bm, 0, 0, canvas.width, canvas.height)
      ctx.filter = 'none'
    }
  })

  if (!docId || !view) return null
  return (
    <div
      data-testid="presentation"
      data-page={page}
      className="fixed inset-0 z-50 grid cursor-none place-items-center bg-black"
      onClick={() => {
        go(1)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        go(-1)
      }}
    >
      <canvas
        ref={canvasRef}
        aria-label={`Page ${page + 1} of ${count}`}
        style={{ width: disp.width * fit, height: disp.height * fit }}
      />
    </div>
  )
}
