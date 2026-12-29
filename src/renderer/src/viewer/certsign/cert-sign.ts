import { useEffect, type RefObject } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import type { SignatureTarget } from '@shared/signing/digital-signatures'
import type { ShapePoint } from '@shared/engine-types'
import { dragBox } from '@shared/annotations/shapes'
import { drafts } from '../annotations/draft-store'
import { locate, pointOnPage, type Live } from '../locate'
import { selection } from '../selection/selection'

/**
 * Signing with a certificate (M9): drawing the box for a new signature
 * field, then the Sign dialog for a target (a new box or an empty field).
 */
interface CertSign {
  /** The document whose pages take a drag for a new signature box. */
  readonly drawing: string | null
  readonly request: { readonly docId: string; readonly target: SignatureTarget } | null
}

export const useCertSign = create<CertSign>(() => ({ drawing: null, request: null }))

/** A click without a drag makes a box this size (points). */
const DEFAULT_BOX: readonly [number, number] = [220, 60]

export const certSign = {
  /** Asks for a box on the pages, then opens the Sign dialog. */
  draw(docId: string): void {
    useCertSign.setState({ drawing: docId, request: null })
    toast.message('Drag a box where the signature goes', { description: 'Press Esc to cancel.' })
  },
  stopDrawing(): void {
    useCertSign.setState({ drawing: null })
  },
  open(docId: string, target: SignatureTarget): void {
    useCertSign.setState({ drawing: null, request: { docId, target } })
  },
  close(): void {
    useCertSign.setState({ request: null })
  }
}

/** Drawing the new signature box on `docId`'s pages, while certSign.draw is on for it. */
export function useCertSignTool(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let dragging = false
    const on = (): boolean => useCertSign.getState().drawing === docId
    const inside = (e: Event): boolean => e.target instanceof Node && el.contains(e.target)

    const onDown = (e: PointerEvent): void => {
      if (!on() || e.button !== 0 || !inside(e)) return
      const at = locate(el, live(), e.clientX, e.clientY, false)
      if (!at) return
      e.stopImmediatePropagation()
      e.preventDefault()
      selection.clear()
      const p: ShapePoint = [at.pt[0], at.pt[1]]
      drafts.set({ docId, page: at.page, tool: 'field', points: [p], cursor: p })
      dragging = true
      el.setPointerCapture(e.pointerId)
    }
    const onMove = (e: PointerEvent): void => {
      if (!on() || !inside(e)) return
      e.stopImmediatePropagation()
      el.style.cursor = 'crosshair'
      const d = drafts.get()
      if (!dragging || d?.tool !== 'field' || d.docId !== docId) return
      const p = pointOnPage(el, live(), e.clientX, e.clientY, d.page)
      if (p) drafts.set({ ...d, cursor: p })
    }
    const onUp = (e: PointerEvent): void => {
      if (!dragging) return
      dragging = false
      e.stopImmediatePropagation()
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      el.style.cursor = ''
      const d = drafts.get()
      drafts.set(null)
      const start = d?.points[0]
      if (!d || d.tool !== 'field' || !start || !on()) return
      const end = pointOnPage(el, live(), e.clientX, e.clientY, d.page) ?? start
      let rect = dragBox(start, end)
      if (rect[2] - rect[0] < 24 || rect[3] - rect[1] < 12)
        rect = [start[0], start[1], start[0] + DEFAULT_BOX[0], start[1] + DEFAULT_BOX[1]]
      certSign.open(docId, { kind: 'new', page: d.page, rect })
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !on()) return
      e.stopImmediatePropagation()
      dragging = false
      drafts.set(null)
      el.style.cursor = ''
      certSign.stopDrawing()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [scrollRef, docId, live])
}
