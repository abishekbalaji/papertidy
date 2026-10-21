import { useEffect, type RefObject } from 'react'
import { hitAnnotation } from '@shared/annot-geometry'
import { locate, ptPerPx, type Live } from '../locate'
import { selection } from '../selection/selection'
import { pageVersion, views } from '../view-store'
import { annotSelection, peekAnnotations } from './annotation-store'
import { setAnnotHover } from './hover'

/** How close (CSS px) the pointer must be to a stroke to grab it. */
const GRAB_PX = 5

/**
 * Select tool: a click on an annotation selects it (Shift+click adds or
 * removes) instead of starting a text selection; a click elsewhere clears
 * the annotation selection and selects text as before. Runs in the capture
 * phase, ahead of the text-selection handlers on the same element.
 */
export function useAnnotationPointer(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    const hitAt = (cx: number, cy: number) => {
      const l = live()
      const at = locate(el, l, cx, cy, false)
      const v = views.get(docId)
      if (!at || !l.layout || !v) return null
      const annots = peekAnnotations(docId, at.page, pageVersion(v, at.page))
      if (!annots) return null
      const hit = hitAnnotation(annots, at.pt, GRAB_PX * ptPerPx(l.layout))
      return hit ? { page: at.page, annot: hit } : null
    }

    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 || (e.target as Element).closest('a, button, input, textarea')) return
      const hit = hitAt(e.clientX, e.clientY)
      if (!hit) {
        if (!e.shiftKey) annotSelection.clear()
        return
      }
      // Ours: the text selection doesn't see this click.
      e.stopImmediatePropagation()
      e.preventDefault()
      el.focus({ preventScroll: true })
      selection.clear()
      annotSelection.select(docId, hit.page, hit.annot.id, e.shiftKey)
    }

    const onMove = (e: PointerEvent): void => {
      if (e.buttons !== 0) return
      const hit = hitAt(e.clientX, e.clientY)
      if (!hit) {
        setAnnotHover(null)
        return
      }
      setAnnotHover(docId, hit.page, hit.annot.id)
      e.stopImmediatePropagation()
      el.style.cursor = 'pointer'
    }

    const onLeave = (): void => {
      setAnnotHover(null)
    }

    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerleave', onLeave)
      setAnnotHover(null)
    }
  }, [scrollRef, docId, live])
}
