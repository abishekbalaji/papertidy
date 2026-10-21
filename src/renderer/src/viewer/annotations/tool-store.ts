import { create } from 'zustand'
import type { AnnotColor, MarkupType } from '@shared/engine-types'

export type ToolId = 'select' | 'highlight' | 'underline' | 'strikeout' | 'squiggly'

/** Tools that turn selected text into markup, and the annotation type each makes. */
export const MARKUP_TOOLS: Partial<Record<ToolId, MarkupType>> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'StrikeOut',
  squiggly: 'Squiggly'
}

/** The colour palette of the Comment toolbar (RGB 0..1). */
export const PALETTE: readonly { readonly name: string; readonly color: AnnotColor }[] = [
  { name: 'Yellow', color: [1, 0.92, 0.23] },
  { name: 'Green', color: [0.42, 0.85, 0.39] },
  { name: 'Cyan', color: [0.31, 0.83, 0.96] },
  { name: 'Pink', color: [1, 0.5, 0.75] },
  { name: 'Orange', color: [1, 0.6, 0.2] },
  { name: 'Red', color: [0.9, 0.12, 0.12] },
  { name: 'Blue', color: [0.13, 0.4, 0.95] },
  { name: 'Purple', color: [0.6, 0.3, 0.9] },
  { name: 'Black', color: [0, 0, 0] }
]

const DEFAULT_COLORS: Record<ToolId, AnnotColor> = {
  select: [1, 0.92, 0.23],
  highlight: [1, 0.92, 0.23],
  underline: [0.13, 0.4, 0.95],
  strikeout: [0.9, 0.12, 0.12],
  squiggly: [0.9, 0.12, 0.12]
}

interface ToolState {
  readonly tool: ToolId
  readonly toolbarOpen: boolean
  /** The colour each tool uses for new annotations. */
  readonly colors: Readonly<Record<ToolId, AnnotColor>>
}

export const useTools = create<ToolState>(() => ({
  tool: 'select',
  toolbarOpen: false,
  colors: DEFAULT_COLORS
}))

export const tools = {
  get: (): ToolState => useTools.getState(),
  setTool(tool: ToolId): void {
    useTools.setState({ tool, ...(tool !== 'select' ? { toolbarOpen: true } : {}) })
  },
  toggleToolbar(): void {
    useTools.setState((s) => ({ toolbarOpen: !s.toolbarOpen, tool: s.toolbarOpen ? 'select' : s.tool }))
  },
  setColor(tool: ToolId, color: AnnotColor): void {
    useTools.setState((s) => ({ colors: { ...s.colors, [tool]: color } }))
  }
}
