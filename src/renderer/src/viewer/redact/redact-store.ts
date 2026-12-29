import { create } from 'zustand'
import type { MarkInfo } from '@shared/engine-types'
import { DEFAULT_APPLY, type ApplyOptions } from '@shared/redaction/redaction'
import { useTools } from '../annotations/tool-store'
import { useContentEdit } from '../content/content-store'

/**
 * Redact mode (M10): View > Redact. Its tools mark text (by selecting it)
 * or areas (by dragging a box); Mark Pages marks whole pages. Marks are
 * Redact annotations until applied.
 */
export type RedactTool = 'text' | 'area'

interface RedactState {
  readonly on: boolean
  readonly tool: RedactTool
  /** The document whose Mark Pages dialog is open. */
  readonly pagesDialog: string | null
  /** Show the pages as they will look: each mark filled, with its label. */
  readonly preview: boolean
  /** How marks are applied (and previewed): fill, label, pictures, vector art. */
  readonly options: ApplyOptions
}

export const useRedact = create<RedactState>(() => ({
  on: false,
  tool: 'text',
  pagesDialog: null,
  preview: false,
  options: DEFAULT_APPLY
}))

export const redact = {
  get: (): RedactState => useRedact.getState(),
  toggle(): void {
    const on = !useRedact.getState().on
    useRedact.setState({ on, tool: 'text' })
    // One editing mode at a time.
    if (on) {
      useTools.setState({ toolbarOpen: false, fillSignOpen: false, tool: 'select' })
      useContentEdit.setState({ on: false, selected: null, editing: null })
    }
  },
  close(): void {
    useRedact.setState({ on: false, preview: false })
  },
  setTool(tool: RedactTool): void {
    useRedact.setState({ tool })
  },
  markPages(docId: string | null): void {
    useRedact.setState({ pagesDialog: docId })
  },
  setPreview(preview: boolean): void {
    useRedact.setState({ preview })
  },
  setOptions(patch: Partial<ApplyOptions>): void {
    useRedact.setState((s) => ({ options: { ...s.options, ...patch } }))
  }
}

// Opening another editing mode leaves Redact.
useTools.subscribe((s, prev) => {
  if ((s.toolbarOpen && !prev.toolbarOpen) || (s.fillSignOpen && !prev.fillSignOpen)) redact.close()
})
useContentEdit.subscribe((s, prev) => {
  if (s.on && !prev.on) redact.close()
})

/** Each document's marks, as the Redact panel last read them (the preview layer draws these). */
export const useMarks = create<{ readonly byDoc: Readonly<Record<string, readonly MarkInfo[]>> }>(() => ({
  byDoc: {}
}))

export const marks = {
  set(docId: string, list: readonly MarkInfo[]): void {
    useMarks.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: list } }))
  },
  forget(docId: string): void {
    useMarks.setState((s) => ({
      byDoc: Object.fromEntries(Object.entries(s.byDoc).filter(([k]) => k !== docId))
    }))
  }
}
