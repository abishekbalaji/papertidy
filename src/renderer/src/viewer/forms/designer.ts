import { useEffect, type RefObject } from 'react'
import { create } from 'zustand'
import type { NewFieldKind, ShapePoint } from '@shared/engine-types'
import { dragBox } from '@shared/annotations/shapes'
import type { CommandBus } from '../../state/commands'
import { drafts } from '../annotations/draft-store'
import { locate, pointOnPage, type Live } from '../locate'
import { selection } from '../selection/selection'
import type { FieldAt } from './form-store'

/**
 * Prepare Form (M6 Part B): the designer is on for the app, with a tool
 * (select, or a kind of field to draw) and one selected field.
 */
interface Designer {
  readonly on: boolean
  readonly tool: 'select' | NewFieldKind
  readonly selected: FieldAt | null
}

export const useDesigner = create<Designer>(() => ({ on: false, tool: 'select', selected: null }))

export const designer = {
  get: (): Designer => useDesigner.getState(),
  toggle(): void {
    useDesigner.setState((s) => ({ on: !s.on, tool: 'select', selected: null }))
  },
  close(): void {
    useDesigner.setState({ on: false, tool: 'select', selected: null })
  },
  setTool(tool: Designer['tool']): void {
    useDesigner.setState({ tool })
  },
  select(at: FieldAt | null): void {
    useDesigner.setState({ selected: at })
  },
  forgetDoc(docId: string): void {
    if (useDesigner.getState().selected?.docId === docId) useDesigner.setState({ selected: null })
  }
}

/** A click without a drag makes a field this size (points). */
const DEFAULT: Readonly<Record<NewFieldKind, readonly [number, number]>> = {
  text: [160, 22],
  checkbox: [14, 14],
  radio: [14, 14],
  combo: [160, 22],
  signature: [200, 50]
}

/**
 * Drawing fields: drag a box on a page (or click for a default size) with a
 * field tool. The new field is selected; the radio tool stays on, and each
 * new button joins the selected button's group.
 */
export function useFieldTool(
  scrollRef: RefObject<HTMLDivElement | null>,
  docId: string,
  live: () => Live,
  commands: CommandBus
): void {
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let dragging = false
    const tool = (): Designer['tool'] => {
      const d = useDesigner.getState()
      return d.on ? d.tool : 'select'
    }
    const inside = (e: Event): boolean => e.target instanceof Node && el.contains(e.target)

    const onDown = (e: PointerEvent): void => {
      if (tool() === 'select' || e.button !== 0 || !inside(e)) return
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
      if (tool() === 'select' || !inside(e)) return
      e.stopImmediatePropagation()
      el.style.cursor = 'crosshair'
      const d = drafts.get()
      if (!dragging || d?.tool !== 'field') return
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
      const kind = tool()
      const start = d?.points[0]
      if (!d || d.tool !== 'field' || !start || kind === 'select') return
      const end = pointOnPage(el, live(), e.clientX, e.clientY, d.page) ?? start
      let rect = dragBox(start, end)
      if (rect[2] - rect[0] < 6 || rect[3] - rect[1] < 6) {
        const [w, h] = DEFAULT[kind]
        rect = [start[0], start[1], start[0] + w, start[1] + h]
      }
      const sel = useDesigner.getState().selected
      const group = kind === 'radio' && sel?.docId === docId && sel.page === d.page ? sel.id : null
      void commands.runEdit(docId, { kind: 'addField', page: d.page, field: kind, rect, group }).then((r) => {
        const id = r.ok ? r.value.created[0] : undefined
        if (id !== undefined) designer.select({ docId, page: d.page, id })
        if (kind !== 'radio') designer.setTool('select')
      })
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || tool() === 'select') return
      e.stopImmediatePropagation()
      dragging = false
      drafts.set(null)
      designer.setTool('select')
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
  }, [scrollRef, docId, live, commands])
}
