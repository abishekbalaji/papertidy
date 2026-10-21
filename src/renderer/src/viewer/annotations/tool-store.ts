import { create } from 'zustand'
import type { AnnotColor, MarkupType } from '@shared/engine-types'
import type { AnnotationToolDefaults } from '@shared/ipc'

export type ToolId =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'squiggly'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'polyline'
  | 'polygon'
  | 'pen'
  | 'eraser'
  | 'note'
  | 'text'
  | 'stamp'

/** Freehand ink and its eraser (M4). */
export const INK_TOOLS: ReadonlySet<ToolId> = new Set(['pen', 'eraser'])

/** Tools that draw a shape on the page (M4). */
export const SHAPE_TOOLS: ReadonlySet<ToolId> = new Set([
  'rect',
  'ellipse',
  'line',
  'arrow',
  'polyline',
  'polygon'
])

/** Tools whose shape has an inside that can be filled. */
export const FILLABLE_TOOLS: ReadonlySet<ToolId> = new Set(['rect', 'ellipse', 'polygon', 'text'])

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
  squiggly: [0.9, 0.12, 0.12],
  rect: [0.9, 0.12, 0.12],
  ellipse: [0.9, 0.12, 0.12],
  line: [0.9, 0.12, 0.12],
  arrow: [0.9, 0.12, 0.12],
  polyline: [0.9, 0.12, 0.12],
  polygon: [0.9, 0.12, 0.12],
  pen: [0.13, 0.4, 0.95],
  eraser: [0, 0, 0],
  note: [1, 0.85, 0.2],
  text: [0, 0, 0],
  stamp: [0.9, 0.12, 0.12]
}

const DEFAULT_WIDTH = 2
/** Text boxes start without a border. */
const DEFAULT_WIDTHS: Partial<Record<ToolId, number>> = { text: 0 }

/** What the stamp tool places: a standard stamp, or an image from My stamps. */
export type StampChoice =
  | { readonly kind: 'standard'; readonly name: string }
  | { readonly kind: 'image'; readonly id: string; readonly name: string }

interface ToolState {
  readonly tool: ToolId
  readonly toolbarOpen: boolean
  /** The colour each tool uses for new annotations. */
  readonly colors: Readonly<Record<ToolId, AnnotColor>>
  /** Stroke width (pt) of shape tools; missing = 2. */
  readonly widths: Readonly<Partial<Record<ToolId, number>>>
  /** Fill of fillable shapes; missing or [] = none. */
  readonly fills: Readonly<Partial<Record<ToolId, AnnotColor>>>
  /** New text boxes: PDF font name (Helv, TiRo, Cour) and size in points. */
  readonly textFont: string
  readonly textSize: number
  readonly stamp: StampChoice
}

export const useTools = create<ToolState>(() => ({
  tool: 'select',
  toolbarOpen: false,
  colors: DEFAULT_COLORS,
  widths: {},
  fills: {},
  textFont: 'Helv',
  textSize: 14,
  stamp: { kind: 'standard', name: 'Approved' }
}))

export const tools = {
  /** Takes the saved choices (settings) over the built-in defaults. */
  hydrate(saved: AnnotationToolDefaults): void {
    useTools.setState((s) => ({
      colors: { ...s.colors, ...(saved.colors as Partial<Record<ToolId, AnnotColor>>) },
      widths: { ...saved.widths },
      fills: { ...saved.fills },
      textFont: saved.textFont,
      textSize: saved.textSize
    }))
  },
  /** The choices worth keeping between runs. */
  defaults(): AnnotationToolDefaults {
    const s = useTools.getState()
    return { colors: s.colors, widths: s.widths, fills: s.fills, textFont: s.textFont, textSize: s.textSize }
  },
  get: (): ToolState => useTools.getState(),
  setTool(tool: ToolId): void {
    useTools.setState({ tool, ...(tool !== 'select' ? { toolbarOpen: true } : {}) })
  },
  toggleToolbar(): void {
    useTools.setState((s) => ({ toolbarOpen: !s.toolbarOpen, tool: s.toolbarOpen ? 'select' : s.tool }))
  },
  setColor(tool: ToolId, color: AnnotColor): void {
    useTools.setState((s) => ({ colors: { ...s.colors, [tool]: color } }))
  },
  width(tool: ToolId): number {
    return useTools.getState().widths[tool] ?? DEFAULT_WIDTHS[tool] ?? DEFAULT_WIDTH
  },
  setWidth(tool: ToolId, width: number): void {
    useTools.setState((s) => ({ widths: { ...s.widths, [tool]: width } }))
  },
  fill(tool: ToolId): AnnotColor {
    return useTools.getState().fills[tool] ?? []
  },
  setStamp(stamp: StampChoice): void {
    useTools.setState({ stamp })
  },
  setTextFont(textFont: string): void {
    useTools.setState({ textFont })
  },
  setTextSize(textSize: number): void {
    useTools.setState({ textSize })
  },
  setFill(tool: ToolId, fill: AnnotColor): void {
    useTools.setState((s) => ({ fills: { ...s.fills, [tool]: fill } }))
  }
}
