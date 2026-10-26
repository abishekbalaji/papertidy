import { create } from 'zustand'
import type { ShapePoint } from '@shared/engine-types'
import type { ToolId } from './tool-store'

/** A shape being drawn: the preview the page shows until the pointer is released. */
export interface Draft {
  readonly docId: string
  readonly page: number
  /** 'crop': a crop box being drawn (M5); 'field': a form field (M6); 'redact': an area to redact (M10). */
  readonly tool: ToolId | 'crop' | 'field' | 'redact'
  /** Drag shapes: [start]. Polylines/polygons: the vertices placed so far. */
  readonly points: readonly ShapePoint[]
  /** Where the pointer is now (page space), already constrained (Shift). */
  readonly cursor: ShapePoint | null
}

export const useDraft = create<{ readonly draft: Draft | null }>(() => ({ draft: null }))

export const drafts = {
  get: (): Draft | null => useDraft.getState().draft,
  set(draft: Draft | null): void {
    useDraft.setState({ draft })
  }
}
