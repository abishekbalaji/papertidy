import { create } from 'zustand'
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
}

export const useRedact = create<RedactState>(() => ({ on: false, tool: 'text', pagesDialog: null }))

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
    useRedact.setState({ on: false })
  },
  setTool(tool: RedactTool): void {
    useRedact.setState({ tool })
  },
  markPages(docId: string | null): void {
    useRedact.setState({ pagesDialog: docId })
  }
}

// Opening another editing mode leaves Redact.
useTools.subscribe((s, prev) => {
  if ((s.toolbarOpen && !prev.toolbarOpen) || (s.fillSignOpen && !prev.fillSignOpen)) redact.close()
})
useContentEdit.subscribe((s, prev) => {
  if (s.on && !prev.on) redact.close()
})
