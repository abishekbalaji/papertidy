import { useEffect, type RefObject } from 'react'
import type { ShapePoint } from '@shared/engine-types'
import { closesPolygon, dragBox, tooSmall } from '@shared/annotations/shapes'
import { editFreeText } from './FreeTextEditor'
import { toast } from 'sonner'
import type { CommandBus } from '../../state/commands'
import { annotationAuthor } from '../../state/settings'
import { constrain, shapeSpec, type ShapeTool } from '../core/shape-spec'
import { locate, pointOnPage, ptPerPx, type Live } from '../locate'
import { selection } from '../selection/selection'
import { annotSelection } from './annotation-store'
import { drafts } from './draft-store'
import { INK_TOOLS, isFillTool, SHAPE_TOOLS, tools, useTools, type FillTool, type ToolId } from './tool-store'
import { fillMarkSpec, todayText, type FillMark } from '@shared/annotations/fill-marks'
import { defaultSignatureWidth } from '@shared/signing/signatures'
import { eraseStrokes, smoothStroke } from '@shared/annotations/ink'
import { pageVersion, views } from '../view-store'
import { peekAnnotations, useFreshNote } from './annotation-store'

/** A second click within this time (ms) and distance (CSS px) is a double-click. */
const DOUBLE_MS = 400
const DOUBLE_PX = 6
/** Clicking this close (CSS px) to the first vertex closes a polygon. */
const CLOSE_PX = 8

const isClickShape = (t: ToolId): boolean => t === 'polyline' || t === 'polygon'
const isDrawTool = (t: ToolId): boolean =>
  SHAPE_TOOLS.has(t) || INK_TOOLS.has(t) || t === 'text' || t === 'stamp'
/** A standard stamp placed with a click; image stamps fit their longer side to STAMP_MAX. */
const STAMP_BOX: readonly [number, number] = [160, 48]
const STAMP_MAX = 200
/** A text box placed with a click (no drag) gets this size (pt). */
const TEXT_BOX: readonly [number, number] = [200, 30]
/** The eraser's reach, in CSS px. */
const ERASER_PX = 6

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

    /** A pen stroke: smoothed, one ink annotation; the pen stays (draw the next stroke). */
    const finishInk = async (points: readonly ShapePoint[], page: number): Promise<void> => {
      const l = live()
      if (!l.layout) return
      const stroke = smoothStroke(points, 0.6 * ptPerPx(l.layout), 0.2 * ptPerPx(l.layout))
      const length = stroke.reduce((n, p, i) => {
        const prev = stroke[i - 1]
        return prev ? n + Math.hypot(p[0] - prev[0], p[1] - prev[1]) : n
      }, 0)
      if (stroke.length < 2 || length < 1) return
      const s = style('pen')
      await commands.run(docId, {
        kind: 'addAnnotations',
        items: [
          {
            page,
            spec: {
              type: 'Ink',
              author: s.author,
              color: s.color,
              opacity: 1,
              borderWidth: s.width,
              ink: [stroke]
            }
          }
        ]
      })
    }

    /** An eraser drag: the parts of ink it passed over go, in one step. */
    const finishErase = async (path: readonly ShapePoint[], page: number): Promise<void> => {
      const l = live()
      const v = views.get(docId)
      if (!l.layout || !v) return
      const radius = ERASER_PX * ptPerPx(l.layout)
      const edits = (peekAnnotations(docId, page, pageVersion(v, page)) ?? [])
        .filter((a) => a.type === 'Ink' && a.editable && a.ink)
        .flatMap((a) => {
          const r = eraseStrokes(a.ink ?? [], path, radius + a.borderWidth / 2)
          return r.changed ? [{ id: a.id, ink: r.strokes }] : []
        })
      if (edits.length > 0) await commands.run(docId, { kind: 'eraseInk', page, edits })
    }

    /** A text box: dragged out, or a default size at the click; then type into it. */
    const finishText = async (start: ShapePoint, end: ShapePoint | null, page: number): Promise<void> => {
      const box = end ? dragBox(start, end) : null
      const size = live().sizes[page]
      const rect: readonly [number, number, number, number] =
        box && !tooSmall(box, 6)
          ? box
          : [
              start[0],
              start[1],
              Math.min(size?.width ?? Infinity, start[0] + TEXT_BOX[0]),
              Math.min(size?.height ?? Infinity, start[1] + TEXT_BOX[1])
            ]
      const t = tools.get()
      const s = style('text')
      const r = await commands.runEdit(docId, {
        kind: 'addAnnotations',
        items: [
          {
            page,
            spec: {
              type: 'FreeText',
              author: s.author,
              color: s.color,
              opacity: 1,
              rect,
              contents: '',
              font: t.textFont,
              size: t.textSize,
              background: s.fill,
              borderWidth: s.width
            }
          }
        ]
      })
      tools.setTool('select')
      const id = r.ok ? r.value.created[0] : undefined
      if (id === undefined) return
      annotSelection.select(docId, page, id)
      editFreeText(docId, id)
    }

    /** A stamp: at the click (default size) or in the dragged box; images keep their proportions. */
    const finishStamp = async (start: ShapePoint, end: ShapePoint | null, page: number): Promise<void> => {
      const choice = tools.get().stamp
      const dragged = end ? dragBox(start, end) : null
      let image: Uint8Array | undefined
      let aspect = STAMP_BOX[0] / STAMP_BOX[1]
      if (choice.kind === 'image') {
        try {
          const buf = await window.papertidy.stamps.read(choice.id)
          image = new Uint8Array(buf)
          const bm = await createImageBitmap(new Blob([buf]))
          aspect = bm.width / Math.max(1, bm.height)
          bm.close()
        } catch {
          toast.error('Couldn’t use that stamp', { description: 'The image is missing or damaged.' })
          return
        }
      }
      const size = live().sizes[page]
      let w = choice.kind === 'image' ? (aspect >= 1 ? STAMP_MAX : STAMP_MAX * aspect) : STAMP_BOX[0]
      let h = choice.kind === 'image' ? (aspect >= 1 ? STAMP_MAX / aspect : STAMP_MAX) : STAMP_BOX[1]
      let x = start[0]
      let y = start[1]
      if (dragged && !tooSmall(dragged, 6)) {
        // Fit inside the dragged box, keeping the stamp's proportions.
        const bw = dragged[2] - dragged[0]
        const bh = dragged[3] - dragged[1]
        const k = Math.min(bw / w, bh / h)
        w *= k
        h *= k
        x = dragged[0]
        y = dragged[1]
      }
      if (size) {
        x = Math.max(0, Math.min(x, size.width - w))
        y = Math.max(0, Math.min(y, size.height - h))
      }
      const s = style('stamp')
      const r = await commands.runEdit(docId, {
        kind: 'addAnnotations',
        items: [
          {
            page,
            spec: {
              type: 'Stamp',
              author: s.author,
              color: s.color,
              opacity: 1,
              rect: [x, y, x + w, y + h],
              ...(image ? { image } : { icon: choice.kind === 'standard' ? choice.name : 'Approved' })
            }
          }
        ]
      })
      tools.setTool('select')
      const id = r.ok ? r.value.created[0] : undefined
      if (id !== undefined) annotSelection.select(docId, page, id)
    }

    const finish = async (end: ShapePoint | null): Promise<void> => {
      const d = drafts.get()
      // A crop box (M5) belongs to the crop tool.
      if (!d || d.docId !== docId || d.tool === 'crop' || d.tool === 'field' || d.tool === 'redact') return
      drafts.set(null)
      if (d.tool === 'stamp') {
        const start = d.points[0]
        if (start) await finishStamp(start, end, d.page)
        return
      }
      if (d.tool === 'text') {
        const start = d.points[0]
        if (start) await finishText(start, end, d.page)
        return
      }
      if (d.tool === 'pen') return finishInk(end ? [...d.points, end] : d.points, d.page)
      if (d.tool === 'eraser') return finishErase(end ? [...d.points, end] : d.points, d.page)
      const spec = shapeSpec(d.tool as ShapeTool, d.points, end, shift, style(d.tool))
      if (!spec) return
      const r = await commands.runEdit(docId, { kind: 'addAnnotations', items: [{ page: d.page, spec }] })
      const id = r.ok ? r.value.created[0] : undefined
      tools.setTool('select')
      if (id !== undefined) annotSelection.select(docId, d.page, id)
    }

    /** The note tool: a note at the click (its top-left), selected with its pop-up open for typing. */
    const placeNote = async (page: number, at: ShapePoint): Promise<void> => {
      const s = style('note')
      const r = await commands.runEdit(docId, {
        kind: 'addAnnotations',
        items: [
          { page, spec: { type: 'Text', author: s.author, color: s.color, opacity: 1, at, icon: 'Comment' } }
        ]
      })
      tools.setTool('select')
      const id = r.ok ? r.value.created[0] : undefined
      if (id === undefined) return
      useFreshNote.setState({ id })
      annotSelection.select(docId, page, id)
    }

    /**
     * A Fill & Sign click (M7): text to type into, today's date, a check, a
     * cross or a dot, at the click. The tool stays, for the next one.
     */
    const placeFill = async (t: FillTool, page: number, at: ShapePoint): Promise<void> => {
      const size = live().sizes[page]
      if (!size || t === 'fs-sign') return
      const mark = t.slice(3) as FillMark
      const s = tools.get()
      const spec = fillMarkSpec(
        mark,
        at,
        size,
        { author: annotationAuthor(), color: s.colors[t], size: s.fillSize },
        mark === 'date' ? todayText() : ''
      )
      const r = await commands.runEdit(docId, { kind: 'addAnnotations', items: [{ page, spec }] })
      const id = r.ok ? r.value.created[0] : undefined
      if (id === undefined) return
      annotSelection.select(docId, page, id)
      if (mark === 'text') editFreeText(docId, id, true)
    }

    /** Where a signature lands for a click at `at`: its centre, kept on the page, and its width. */
    const signatureSpot = (page: number, at: ShapePoint): { center: ShapePoint; width: number } | null => {
      const s = tools.get().signing
      const size = live().sizes[page]
      if (!s || !size) return null
      const aspect = s.payload.width / s.payload.height
      const width = Math.min(defaultSignatureWidth(s.entry.kind, aspect), size.width)
      const height = width / aspect
      const clamp = (v: number, half: number, max: number): number => Math.max(half, Math.min(max - half, v))
      return {
        center: [clamp(at[0], width / 2, size.width), clamp(at[1], height / 2, size.height)],
        width
      }
    }

    /** The Sign tool (M7): the chosen signature at the click; then back to Select, with it selected. */
    const placeSignature = async (page: number, at: ShapePoint): Promise<void> => {
      const s = tools.get().signing
      const spot = signatureSpot(page, at)
      if (!s || !spot) return
      drafts.set(null)
      const r = await commands.runEdit(docId, {
        kind: 'addSignature',
        page,
        signature: s.entry.kind,
        payload: s.payload,
        center: spot.center,
        width: spot.width,
        rotation: 0,
        author: annotationAuthor()
      })
      tools.setTool('select')
      const id = r.ok ? r.value.created[0] : undefined
      if (id !== undefined) annotSelection.select(docId, page, id)
    }

    const onDown = (e: PointerEvent): void => {
      const t = tool()
      if (
        t === 'fs-sign' &&
        e.button === 0 &&
        !(e.target as Element).closest(
          'a, button, input, textarea, select, [data-popup], [data-field], [data-content-edit], [data-handle]'
        )
      ) {
        const at = locate(el, live(), e.clientX, e.clientY, false)
        if (!at) return
        e.stopImmediatePropagation()
        e.preventDefault()
        el.focus({ preventScroll: true })
        selection.clear()
        void placeSignature(at.page, [at.pt[0], at.pt[1]])
        return
      }
      if (
        isFillTool(t) &&
        e.button === 0 &&
        !(e.target as Element).closest(
          'a, button, input, textarea, select, [data-popup], [data-field], [data-content-edit]'
        )
      ) {
        const at = locate(el, live(), e.clientX, e.clientY, false)
        if (!at) return
        e.stopImmediatePropagation()
        e.preventDefault()
        // Takes focus from a text being typed, which saves it first.
        el.focus({ preventScroll: true })
        selection.clear()
        void placeFill(t, at.page, [at.pt[0], at.pt[1]])
        return
      }
      if (
        t === 'note' &&
        e.button === 0 &&
        !(e.target as Element).closest('a, button, input, textarea, [data-popup]')
      ) {
        const at = locate(el, live(), e.clientX, e.clientY, false)
        if (!at) return
        e.stopImmediatePropagation()
        e.preventDefault()
        selection.clear()
        void placeNote(at.page, [at.pt[0], at.pt[1]])
        return
      }
      if (
        e.button !== 0 ||
        !isDrawTool(t) ||
        (e.target as Element).closest('a, button, input, textarea, [data-popup]')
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
      if (t === 'note') {
        e.stopImmediatePropagation()
        el.style.cursor = 'copy'
        return
      }
      if (t === 'fs-sign') {
        // The signature follows the pointer (a ghost) until it is placed.
        e.stopImmediatePropagation()
        const at = locate(el, live(), e.clientX, e.clientY, false)
        const spot = at ? signatureSpot(at.page, [at.pt[0], at.pt[1]]) : null
        el.style.cursor = spot ? 'copy' : ''
        drafts.set(
          at && spot
            ? { docId, page: at.page, tool: 'fs-sign', points: [spot.center], cursor: spot.center }
            : null
        )
        return
      }
      if (isFillTool(t)) {
        if (e.buttons !== 0) return
        el.style.cursor = t === 'fs-text' ? 'text' : 'crosshair'
        return
      }
      if (!isDrawTool(t)) return
      e.stopImmediatePropagation()
      el.style.cursor = 'crosshair'
      const d = drafts.get()
      if (!d || d.docId !== docId) return
      if (INK_TOOLS.has(t)) {
        if (!dragging) return
        // Every sample the pointer produced since the last event, for a smooth line.
        const samples = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e]
        const added: ShapePoint[] = []
        for (const s of samples.length > 0 ? samples : [e]) {
          const q = pointOnPage(el, live(), s.clientX, s.clientY, d.page)
          if (q) added.push(q)
        }
        drafts.set({ ...d, points: [...d.points, ...added], cursor: added[added.length - 1] ?? d.cursor })
        return
      }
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
      // The signature ghost is no shape: Esc leaves the Sign tool (App handles that).
      if (
        !d ||
        d.docId !== docId ||
        d.tool === 'crop' ||
        d.tool === 'field' ||
        d.tool === 'redact' ||
        d.tool === 'fs-sign'
      )
        return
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

    const onLeave = (): void => {
      if (drafts.get()?.tool === 'fs-sign') drafts.set(null)
    }

    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('pointerup', onUp, true)
    el.addEventListener('pointercancel', onUp, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('pointerup', onUp, true)
      el.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('keydown', onKey, true)
      offTools()
      drafts.set(null)
    }
  }, [scrollRef, docId, live, commands])
}
