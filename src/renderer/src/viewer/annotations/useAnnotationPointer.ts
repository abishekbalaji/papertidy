import { useEffect, type RefObject } from 'react'
import type { AnnotInfo, ShapePoint } from '@shared/engine-types'
import { annotationsInBox, hitAnnotation } from '@shared/annotations/annot-geometry'
import { hitTest } from '@shared/text/text'
import { clampMove, resizeBox, type Handle } from '@shared/annotations/annot-transform'
import { normalizeAngle, pointerAngle } from '@shared/signing/signatures'
import type { CommandBus } from '../../state/commands'
import { locate, pointOnPage, ptPerPx, type Live } from '../locate'
import type { RenderService } from '../render-service'
import { peekPageText, selection } from '../selection/selection'
import { pageVersion, views } from '../view-store'
import { annotSelection, peekAnnotations } from './annotation-store'
import { setAnnotHover } from './hover'
import { markupSelection } from './markup'
import { isFillTool, MARKUP_TOOLS, tools } from './tool-store'
import { transforms } from './transform-store'
import { editFreeText } from './FreeTextEditor'

/** How close (CSS px) the pointer must be to a stroke to grab it. */
const GRAB_PX = 5
/** A press becomes a drag (move) after this many CSS px. */
const DRAG_PX = 3
/** Smallest size (page units) a resize can make. */
const MIN_SIZE = 4

type Gesture =
  | {
      kind: 'move'
      page: number
      ids: number[]
      start: ShapePoint
      moved: boolean
      collapseTo: number | null
    }
  | { kind: 'resize'; page: number; annot: AnnotInfo; handle: Handle }
  | { kind: 'line'; page: number; annot: AnnotInfo; end: 0 | 1 }
  | { kind: 'rotate'; page: number; annot: AnnotInfo; center: ShapePoint; from: number }
  /** M21: one vertex of a polyline or polygon. */
  | { kind: 'vertex'; page: number; annot: AnnotInfo; index: number }
  /** M21: a marquee from blank page space; `base` is kept when Shift was held. */
  | { kind: 'marquee'; page: number; start: ShapePoint; base: readonly number[] }

/**
 * Select tool: a click on an annotation selects it (Shift+click adds or
 * removes) instead of starting a text selection; dragging moves the
 * selection; the handles resize (or move a line's ends). A click elsewhere
 * clears the annotation selection and selects text as before. Runs in the
 * capture phase, ahead of the text-selection handlers on the same element.
 */
/** How close text must be for a press to select text rather than start a marquee (as text selection's own start tolerance). */
const TEXT_NEAR_PT = 24

/**
 * Each document's annotation hit test (client point → the annotation under it),
 * for the page's right-click menu (M21): overlays let the pointer through, so
 * the menu can't tell from the event's target.
 */
export const annotationHitTests = new Map<
  string,
  (clientX: number, clientY: number) => { readonly page: number; readonly annot: AnnotInfo } | null
>()

export function useAnnotationPointer(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live,
  render: RenderService,
  commands: CommandBus
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let gesture: Gesture | null = null
    /** For double-click (Chromium's PointerEvent.detail is always 0). */
    let lastDown = { t: 0, id: -1 }

    const pageAnnots = (page: number): readonly AnnotInfo[] => {
      const v = views.get(docId)
      return v ? (peekAnnotations(docId, page, pageVersion(v, page)) ?? []) : []
    }

    const hitAt = (cx: number, cy: number) => {
      const l = live()
      const at = locate(el, l, cx, cy, false)
      if (!at || !l.layout) return null
      const hit = hitAnnotation(pageAnnots(at.page), at.pt, GRAB_PX * ptPerPx(l.layout))
      return hit ? { page: at.page, pt: at.pt, annot: hit } : null
    }
    annotationHitTests.set(docId, hitAt)

    const begin = (e: PointerEvent, g: Gesture): void => {
      gesture = g
      e.stopImmediatePropagation()
      e.preventDefault()
      el.focus({ preventScroll: true })
      el.setPointerCapture(e.pointerId)
      selection.clear()
    }

    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0) return
      const target = e.target as Element
      // Markup tools select text (the text-selection handlers do that); see onUp.
      // Fill & Sign tools (M7) act as Select on what they placed: click, drag and resize it.
      const t = tools.get().tool
      if (
        t !== 'select' &&
        !(isFillTool(t) && (target.closest('[data-handle]') || hitAt(e.clientX, e.clientY)))
      ) {
        annotSelection.clear()
        return
      }
      if (target.closest('[data-popup]')) return
      const handle = target.closest('[data-handle]')
      if (handle) {
        const sel = annotSelection.get()
        const annot = pageAnnots(sel.page).find((a) => String(a.id) === handle.getAttribute('data-annot-id'))
        const h = handle.getAttribute('data-handle') ?? ''
        if (!annot) return
        if (h === 'rotate') {
          const [x0, y0, x1, y1] = annot.rect
          const center: ShapePoint = [(x0 + x1) / 2, (y0 + y1) / 2]
          const p = pointOnPage(el, live(), e.clientX, e.clientY, sel.page)
          if (!p) return
          begin(e, { kind: 'rotate', page: sel.page, annot, center, from: pointerAngle(center, p) })
          return
        }
        if (h.startsWith('vertex-')) {
          const index = Number(h.slice('vertex-'.length))
          if (annot.vertices && Number.isInteger(index) && annot.vertices[index])
            begin(e, { kind: 'vertex', page: sel.page, annot, index })
          return
        }
        if (h.startsWith('end-'))
          begin(e, { kind: 'line', page: sel.page, annot, end: h === 'end-1' ? 1 : 0 })
        else begin(e, { kind: 'resize', page: sel.page, annot, handle: h as Handle })
        return
      }
      if (target.closest('a, button, input, textarea, select, [data-field], [data-content-edit]')) return
      const hit = hitAt(e.clientX, e.clientY)
      if (!hit) {
        const sel = annotSelection.get()
        const base = e.shiftKey && sel.docId === docId ? sel.ids : []
        if (!e.shiftKey) annotSelection.clear()
        // M21: in Comment mode, a drag from blank space (no text near) draws a marquee.
        if (t === 'select' && tools.get().toolbarOpen) {
          const at = locate(el, live(), e.clientX, e.clientY, false)
          const text = at ? peekPageText(docId, at.page) : undefined
          const nearText = !at || (text !== undefined && hitTest(text.lines, at.pt, TEXT_NEAR_PT) !== null)
          if (at && !nearText)
            begin(e, {
              kind: 'marquee',
              page: at.page,
              start: at.pt,
              base: sel.page === at.page ? base : []
            })
        }
        return
      }
      // Double-click on a text box: type into it.
      const now0 = performance.now()
      const double = lastDown.id === hit.annot.id && now0 - lastDown.t < 400
      lastDown = { t: now0, id: hit.annot.id }
      if (double && hit.annot.type === 'FreeText' && hit.annot.editable) {
        e.stopImmediatePropagation()
        e.preventDefault()
        annotSelection.select(docId, hit.page, hit.annot.id)
        editFreeText(docId, hit.annot.id)
        return
      }
      const sel = annotSelection.get()
      const inSelection = sel.docId === docId && sel.page === hit.page && sel.ids.includes(hit.annot.id)
      if (e.shiftKey || !inSelection) annotSelection.select(docId, hit.page, hit.annot.id, e.shiftKey)
      const now = annotSelection.get()
      const list = pageAnnots(hit.page).filter((a) => now.ids.includes(a.id))
      begin(e, {
        kind: 'move',
        page: hit.page,
        ids: list.filter((a) => a.movable).length === list.length ? [...now.ids] : [],
        start: [hit.pt[0], hit.pt[1]],
        moved: false,
        // A plain click inside a multi-selection selects just that one (unless it turns into a drag).
        collapseTo: inSelection && !e.shiftKey && now.ids.length > 1 ? hit.annot.id : null
      })
    }

    const onMove = (e: PointerEvent): void => {
      const g = gesture
      if (g) {
        e.stopImmediatePropagation()
        const l = live()
        const p = pointOnPage(el, l, e.clientX, e.clientY, g.page)
        const size = l.sizes[g.page]
        if (!p || !l.layout || !size) return
        if (g.kind === 'move') {
          if (g.ids.length === 0) return
          const dist = Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) / ptPerPx(l.layout)
          if (!g.moved && dist < DRAG_PX) return
          g.moved = true
          const boxes = pageAnnots(g.page)
            .filter((a) => g.ids.includes(a.id))
            .map((a) => a.rect)
          const [dx, dy] = clampMove(boxes, p[0] - g.start[0], p[1] - g.start[1], size)
          transforms.set({ kind: 'move', docId, page: g.page, ids: g.ids, dx, dy })
        } else if (g.kind === 'resize') {
          // Stamps keep their proportions; Shift does for the rest.
          const keep = e.shiftKey || g.annot.type === 'Stamp'
          const rect = resizeBox(g.annot.rect, g.handle, p, keep, MIN_SIZE)
          transforms.set({ kind: 'resize', docId, page: g.page, id: g.annot.id, handle: g.handle, rect })
        } else if (g.kind === 'vertex') {
          const vertices = (g.annot.vertices ?? []).map((v, i): ShapePoint =>
            i === g.index ? [p[0], p[1]] : [v[0], v[1]]
          )
          transforms.set({ kind: 'vertices', docId, page: g.page, id: g.annot.id, vertices })
        } else if (g.kind === 'marquee') {
          transforms.set({ kind: 'marquee', docId, page: g.page, from: g.start, to: [p[0], p[1]] })
        } else if (g.kind === 'rotate') {
          // Turned by how far the pointer went round the centre; Shift snaps to 15°.
          const start = g.annot.signature?.rotation ?? 0
          const rotation = normalizeAngle(start + pointerAngle(g.center, p) - g.from, e.shiftKey ? 15 : 0)
          transforms.set(
            rotation === start ? null : { kind: 'rotate', docId, page: g.page, id: g.annot.id, rotation }
          )
        } else if (g.annot.line) {
          const line: [ShapePoint, ShapePoint] = [g.annot.line[0], g.annot.line[1]]
          line[g.end] = [p[0], p[1]]
          transforms.set({ kind: 'line', docId, page: g.page, id: g.annot.id, line })
        }
        return
      }
      if (e.buttons !== 0 || tools.get().tool !== 'select') return
      if ((e.target as Element).closest('[data-handle], [data-popup]')) {
        e.stopImmediatePropagation()
        return
      }
      const hit = hitAt(e.clientX, e.clientY)
      if (!hit) {
        setAnnotHover(null)
        return
      }
      setAnnotHover(docId, hit.page, hit.annot.id)
      e.stopImmediatePropagation()
      el.style.cursor = hit.annot.movable ? 'move' : 'pointer'
    }

    const commit = (): void => {
      const d = transforms.get()
      transforms.set(null)
      if (!d || d.docId !== docId) return
      if (d.kind === 'move' && (d.dx !== 0 || d.dy !== 0))
        void commands.run(docId, { kind: 'moveAnnotations', page: d.page, ids: d.ids, dx: d.dx, dy: d.dy })
      else if (d.kind === 'resize')
        void commands.run(docId, { kind: 'resizeAnnotation', page: d.page, id: d.id, rect: d.rect })
      else if (d.kind === 'line')
        void commands.run(docId, { kind: 'setLineEnds', page: d.page, id: d.id, line: d.line })
      else if (d.kind === 'vertices')
        void commands.run(docId, { kind: 'setVertices', page: d.page, id: d.id, vertices: d.vertices })
      else if (d.kind === 'rotate')
        void commands.run(docId, { kind: 'rotateSignature', page: d.page, id: d.id, rotation: d.rotation })
    }

    const onUpCapture = (e: PointerEvent): void => {
      const g = gesture
      if (!g) return
      gesture = null
      e.stopImmediatePropagation()
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      if (g.kind === 'move' && !g.moved && g.collapseTo !== null)
        annotSelection.select(docId, g.page, g.collapseTo)
      if (g.kind === 'marquee') {
        const d = transforms.get()
        transforms.set(null)
        // A click without a drag only cleared the selection (above).
        if (d?.kind === 'marquee') {
          const picked = annotationsInBox(pageAnnots(g.page), d.from, d.to)
          annotSelection.selectMany(docId, g.page, [...g.base, ...picked])
        }
        return
      }
      commit()
    }

    // After the text-selection handlers (registered earlier, same phase) end a drag.
    const onUp = (e: PointerEvent): void => {
      if (e.button !== 0) return
      const tool = tools.get().tool
      const markup = MARKUP_TOOLS[tool]
      if (markup) void markupSelection(render, commands, docId, markup, tool, false)
    }

    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !gesture) return
      // Esc during a drag cancels it.
      e.stopImmediatePropagation()
      gesture = null
      transforms.set(null)
    }

    const onLeave = (): void => {
      setAnnotHover(null)
    }

    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerup', onUpCapture, true)
    el.addEventListener('pointercancel', onUpCapture, true)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    return () => {
      if (annotationHitTests.get(docId) === hitAt) annotationHitTests.delete(docId)
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerup', onUpCapture, true)
      el.removeEventListener('pointercancel', onUpCapture, true)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
      setAnnotHover(null)
      transforms.set(null)
    }
  }, [scrollRef, docId, live, render, commands])
}
