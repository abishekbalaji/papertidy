import { useEffect, type RefObject } from 'react'
import type { ShapePoint } from '@shared/engine-types'
import { closesPolygon } from '@shared/shapes'
import type { CommandBus } from '../../state/commands'
import { annotationAuthor } from '../../state/settings'
import { constrain, shapeSpec, type ShapeTool } from '../core/shape-spec'
import { locate, pointOnPage, ptPerPx, type Live } from '../locate'
import { selection } from '../selection/selection'
import { annotSelection } from './annotation-store'
import { drafts } from './draft-store'
import { SHAPE_TOOLS, tools, useTools, type ToolId } from './tool-store'

/** A second click within this time (ms) and distance (CSS px) is a double-click. */
const DOUBLE_MS = 400
const DOUBLE_PX = 6
/** Clicking this close (CSS px) to the first vertex closes a polygon. */
const CLOSE_PX = 8

const isClickShape = (t: ToolId): boolean => t === 'polyline' || t === 'polygon'

/**
 * Drawing tools (M4): rectangle, ellipse, line and arrow by dragging;
 * polyline and polygon by clicking vertices (double-click or Enter
 * finishes, clicking the first vertex closes a polygon, Esc cancels).
 * Shift draws squares and circles and snaps lines to 45°. A finished shape
 * is selected and the tool goes back to Select (Acrobat's default).
 */
export function useDrawingTools(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live,
  commands: CommandBus
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let dragging = false
    let shift = false
    let lastClick = { t: 0, x: 0, y: 0 }

    const tool = (): ToolId => tools.get().tool
    const style = (t: ToolId) => ({
      author: annotationAuthor(),
      color: tools.get().colors[t],
      width: tools.width(t),
      fill: tools.fill(t),
      opacity: 1
    })

    const finish = async (end: ShapePoint | null): Promise<void> => {
      const d = drafts.get()
      drafts.set(null)
      if (!d || d.docId !== docId) return
      const spec = shapeSpec(d.tool as ShapeTool, d.points, end, shift, style(d.tool))
      if (!spec) return
      const r = await commands.runEdit(docId, { kind: 'addAnnotations', items: [{ page: d.page, spec }] })
      const id = r.ok ? r.value.created[0] : undefined
      tools.setTool('select')
      if (id !== undefined) annotSelection.select(docId, d.page, id)
    }

    const onDown = (e: PointerEvent): void => {
      const t = tool()
      if (
        e.button !== 0 ||
        !SHAPE_TOOLS.has(t) ||
        (e.target as Element).closest('a, button, input, textarea')
      )
        return
      e.stopImmediatePropagation()
      e.preventDefault()
      el.focus({ preventScroll: true })
      shift = e.shiftKey
      const d = drafts.get()
      const l = live()
      if (isClickShape(t) && d && d.docId === docId) {
        // Next vertex of a polyline/polygon on the draft's page.
        const p = pointOnPage(el, l, e.clientX, e.clientY, d.page)
        if (!p || !l.layout) return
        const last = d.points[d.points.length - 1] ?? p
        const v = constrain(t as ShapeTool, last, p, shift)
        const now = performance.now()
        const double =
          now - lastClick.t < DOUBLE_MS &&
          Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < DOUBLE_PX
        lastClick = { t: now, x: e.clientX, y: e.clientY }
        if (double) {
          void finish(null)
          return
        }
        if (t === 'polygon' && closesPolygon(d.points, v, CLOSE_PX * ptPerPx(l.layout))) {
          void finish(null)
          return
        }
        drafts.set({ ...d, points: [...d.points, v], cursor: v })
        return
      }
      const at = locate(el, l, e.clientX, e.clientY, false)
      if (!at) return
      selection.clear()
      annotSelection.clear()
      const p: ShapePoint = [at.pt[0], at.pt[1]]
      lastClick = { t: performance.now(), x: e.clientX, y: e.clientY }
      drafts.set({ docId, page: at.page, tool: t, points: [p], cursor: p })
      if (!isClickShape(t)) {
        dragging = true
        el.setPointerCapture(e.pointerId)
      }
    }

    const onMove = (e: PointerEvent): void => {
      const t = tool()
      if (!SHAPE_TOOLS.has(t)) return
      e.stopImmediatePropagation()
      el.style.cursor = 'crosshair'
      const d = drafts.get()
      if (!d || d.docId !== docId) return
      const p = pointOnPage(el, live(), e.clientX, e.clientY, d.page)
      if (!p) return
      shift = e.shiftKey
      const anchor = isClickShape(t) ? (d.points[d.points.length - 1] ?? p) : (d.points[0] ?? p)
      drafts.set({ ...d, cursor: constrain(t as ShapeTool, anchor, p, shift) })
    }

    const onUp = (e: PointerEvent): void => {
      if (!dragging) return
      dragging = false
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      const d = drafts.get()
      const p = d ? pointOnPage(el, live(), e.clientX, e.clientY, d.page) : null
      shift = e.shiftKey
      void finish(p)
    }

    const onKey = (e: KeyboardEvent): void => {
      const d = drafts.get()
      if (!d || d.docId !== docId) return
      if (e.key === 'Escape') {
        // Cancels the shape; the tool stays (a second Esc goes back to Select).
        e.stopImmediatePropagation()
        dragging = false
        drafts.set(null)
      } else if (e.key === 'Enter' && isClickShape(d.tool)) {
        e.stopImmediatePropagation()
        e.preventDefault()
        void finish(null)
      }
    }

    // Leaving a drawing tool drops an unfinished shape.
    const offTools = useTools.subscribe((s, prev) => {
      if (s.tool !== prev.tool) drafts.set(null)
    })

    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerup', onUp, true)
    el.addEventListener('pointercancel', onUp, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerup', onUp, true)
      el.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('keydown', onKey, true)
      offTools()
      drafts.set(null)
    }
  }, [scrollRef, docId, live, commands])
}
