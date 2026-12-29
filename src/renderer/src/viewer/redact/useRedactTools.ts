import { useEffect, type RefObject } from 'react'
import type { PageText, ShapePoint } from '@shared/engine-types'
import { selectionQuads } from '@shared/annotations/markup'
import { dragBox } from '@shared/annotations/shapes'
import type { CommandBus } from '../../state/commands'
import { drafts } from '../annotations/draft-store'
import { locate, pointOnPage, type Live } from '../locate'
import type { RenderService } from '../render-service'
import { loadPageText, selection, useSelection } from '../selection/selection'
import { useRedact } from './redact-store'

/** The selected text of `docId` becomes marks, one item per page. False if nothing was selected. */
export async function markSelection(
  render: RenderService,
  commands: CommandBus,
  docId: string
): Promise<boolean> {
  const { docId: selDoc } = useSelection.getState()
  const range = selDoc === docId ? selection.range(docId) : null
  if (!range) return false
  const [start, end] = range
  const pages: PageText[] = []
  for (let p = start.page; p <= end.page; p++) pages.push(await loadPageText(render, docId, p))
  const quads = selectionQuads(pages, start, end)
  selection.clear()
  if (quads.length === 0) return false
  await commands.run(docId, {
    kind: 'addRedactions',
    items: quads.map((q) => ({ page: q.page, quads: q.quads }))
  })
  return true
}

/**
 * Redact mode's tools on `docId`'s pages: Mark Text turns each text
 * selection into marks when the drag ends; Mark Area marks a dragged box.
 */
export function useRedactTools(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live,
  render: RenderService,
  commands: CommandBus
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let dragging = false
    const tool = (): 'text' | 'area' | null => {
      const s = useRedact.getState()
      return s.on ? s.tool : null
    }
    const inside = (e: Event): boolean => e.target instanceof Node && el.contains(e.target)

    const onDown = (e: PointerEvent): void => {
      if (tool() !== 'area' || e.button !== 0 || !inside(e)) return
      const at = locate(el, live(), e.clientX, e.clientY, false)
      if (!at) return
      e.stopImmediatePropagation()
      e.preventDefault()
      selection.clear()
      const p: ShapePoint = [at.pt[0], at.pt[1]]
      drafts.set({ docId, page: at.page, tool: 'redact', points: [p], cursor: p })
      dragging = true
      el.setPointerCapture(e.pointerId)
    }
    const onMove = (e: PointerEvent): void => {
      if (tool() !== 'area' || !inside(e)) return
      e.stopImmediatePropagation()
      el.style.cursor = 'crosshair'
      const d = drafts.get()
      if (!dragging || d?.tool !== 'redact' || d.docId !== docId) return
      const p = pointOnPage(el, live(), e.clientX, e.clientY, d.page)
      if (p) drafts.set({ ...d, cursor: p })
    }
    const onUpCapture = (e: PointerEvent): void => {
      if (!dragging) return
      dragging = false
      e.stopImmediatePropagation()
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      el.style.cursor = ''
      const d = drafts.get()
      drafts.set(null)
      const start = d?.points[0]
      if (!d || d.tool !== 'redact' || !start) return
      const end = pointOnPage(el, live(), e.clientX, e.clientY, d.page) ?? start
      const rect = dragBox(start, end)
      // A click, or a sliver: nothing to mark.
      if (rect[2] - rect[0] < 3 || rect[3] - rect[1] < 3) return
      void commands.run(docId, { kind: 'addRedactions', items: [{ page: d.page, rect }] })
    }
    // After the text-selection handlers (registered earlier, same phase) end a drag.
    const onUp = (e: PointerEvent): void => {
      if (e.button !== 0 || tool() !== 'text' || !inside(e)) return
      void markSelection(render, commands, docId)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !dragging) return
      e.stopImmediatePropagation()
      dragging = false
      drafts.set(null)
      el.style.cursor = ''
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUpCapture, true)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUpCapture, true)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [scrollRef, docId, live, render, commands])
}
