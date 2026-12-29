import { useEffect, type RefObject } from 'react'
import { create } from 'zustand'
import type { ShapePoint } from '@shared/engine-types'
import { dragBox } from '@shared/annotations/shapes'
import { drafts } from '../annotations/draft-store'
import { organizer } from '../core/organizer-store'
import { locate, pointOnPage, type Live } from '../locate'
import { selection } from '../selection/selection'

/** Crop by drawing (M5): the document whose pages take a drawn box, or null. */
export const useCropMode = create<{ readonly docId: string | null }>(() => ({ docId: null }))

export const cropMode = {
  start(docId: string): void {
    useCropMode.setState({ docId })
  },
  stop(): void {
    useCropMode.setState({ docId: null })
    if (drafts.get()?.tool === 'crop') drafts.set(null)
  }
}

/** Boxes smaller than this (points) are a click, not a crop. */
const MIN = 6

/**
 * While crop mode is on: drag a box on a page, then the Crop dialog opens
 * with it as that page's crop. Esc leaves crop mode. Listens on the window
 * in the capture phase, ahead of text selection and the annotation tools.
 */
export function useCropTool(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let dragging = false
    const active = (): boolean => useCropMode.getState().docId === docId
    const inside = (e: Event): boolean => e.target instanceof Node && el.contains(e.target)

    const onDown = (e: PointerEvent): void => {
      if (!active() || e.button !== 0 || !inside(e)) return
      const at = locate(el, live(), e.clientX, e.clientY, false)
      if (!at) return
      e.stopImmediatePropagation()
      e.preventDefault()
      selection.clear()
      const p: ShapePoint = [at.pt[0], at.pt[1]]
      drafts.set({ docId, page: at.page, tool: 'crop', points: [p], cursor: p })
      dragging = true
      el.setPointerCapture(e.pointerId)
    }
    const onMove = (e: PointerEvent): void => {
      if (!active() || !inside(e)) return
      e.stopImmediatePropagation()
      el.style.cursor = 'crosshair'
      const d = drafts.get()
      if (!dragging || d?.tool !== 'crop') return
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
      const end = d ? (pointOnPage(el, live(), e.clientX, e.clientY, d.page) ?? d.cursor) : null
      if (!d || d.tool !== 'crop' || !start || !end) return
      const rect = dragBox(start, end)
      if (rect[2] - rect[0] < MIN || rect[3] - rect[1] < MIN) return
      cropMode.stop()
      organizer.openCropDialog(docId, { page: d.page, rect })
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!active() || e.key !== 'Escape') return
      e.stopImmediatePropagation()
      dragging = false
      el.style.cursor = ''
      cropMode.stop()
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
