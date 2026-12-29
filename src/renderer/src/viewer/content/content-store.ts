import { create } from 'zustand'
import type {
  ContentObjectInfo,
  EditableLink,
  LinkEditTarget,
  TextBoxSpec,
  TextLineInfo
} from '@shared/engine-types'
import { familyStyle, fontKey, type FontFamily, type FontRef } from '@shared/text/fonts'
import type { TextAlign } from '@shared/text/text-layout'
import type { RenderService } from '../render-service'
import { useTools } from '../annotations/tool-store'
import { BUILT_IN_FAMILIES, familyOf, useFontFamilies } from './font-source'

/** How new text looks, and what the toolbar shows for the selected text. */
export interface TextStyle {
  readonly family: string
  readonly bold: boolean
  readonly italic: boolean
  readonly size: number
  readonly color: readonly [number, number, number]
  readonly align: TextAlign
}

/** `edittext`: Edit Text (X1), a line of the page's own text. */
export type ContentTool = 'select' | 'text' | 'image' | 'link' | 'edittext'

/** A picture chosen with Add image, waiting to be placed (pixels, for its proportions). */
export interface PendingImage {
  readonly bytes: Uint8Array
  readonly width: number
  readonly height: number
}

/** A text box being typed into: a new one (id null) or one PaperTidy added before. */
export interface TextEditing {
  readonly docId: string
  readonly page: number
  readonly id: number | null
  /** Top-left in page space, and width, in points. */
  readonly x: number
  readonly y: number
  readonly width: number
  readonly text: string
  readonly style: TextStyle
  /** Opened from the keyboard on a line of Edit Text: focus goes back to it after. */
  readonly returnTo?: LineTarget
}

/** A line of a page's text, for keyboard focus in Edit Text (X1): by index, or nearest a box. */
export interface LineTarget {
  readonly docId: string
  readonly page: number
  /** Its index in the page's lines; −1 for the last. */
  readonly index: number
  /** When set, the line nearest this box wins (lines may have moved after an edit). */
  readonly bbox?: readonly [number, number, number, number]
}

/** A line of the page's own text being changed (X1). */
export interface LineEditing {
  readonly docId: string
  readonly page: number
  readonly info: TextLineInfo
  readonly text: string
  /** Opened from the keyboard: focus goes back to that line after. */
  readonly returnTo?: LineTarget
}

interface ContentEditState {
  /** View > Edit Content (M8). */
  readonly on: boolean
  readonly tool: ContentTool
  readonly selected: {
    readonly docId: string
    readonly page: number
    readonly id: number
    readonly kind: 'text' | 'image' | 'other' | 'link'
  } | null
  readonly editing: TextEditing | null
  readonly style: TextStyle
  readonly image: PendingImage | null
  /** The link dialog: a new link over `rect` (id null) or an existing one. */
  readonly linkDialog: LinkDialogState | null
  readonly line: LineEditing | null
  /**
   * Edit Text from the keyboard: the line that has (or should take) focus.
   * `seq` grows with each request, so the page's line group moves focus once.
   */
  readonly lineFocus: (LineTarget & { readonly seq: number }) | null
  /**
   * Lines replaced this session (X1): by document, the text box that
   * replaced each, with what it says (shown on hover).
   */
  readonly replaced: Readonly<Record<string, Readonly<Record<number, string>>>>
}

export interface LinkDialogState {
  readonly docId: string
  readonly page: number
  readonly id: number | null
  readonly rect: readonly [number, number, number, number]
  readonly target: LinkEditTarget | { readonly kind: 'other' } | null
}

export const useContentEdit = create<ContentEditState>(() => ({
  on: false,
  tool: 'select',
  selected: null,
  editing: null,
  image: null,
  linkDialog: null,
  line: null,
  lineFocus: null,
  replaced: {},
  style: { family: 'Helvetica', bold: false, italic: false, size: 12, color: [0, 0, 0], align: 'left' }
}))

export const contentEdit = {
  get: (): ContentEditState => useContentEdit.getState(),
  toggle(): void {
    const on = !useContentEdit.getState().on
    useContentEdit.setState({
      on,
      tool: 'select',
      selected: null,
      editing: null,
      line: null,
      lineFocus: null
    })
    // One editing mode at a time: comments and Fill & Sign close.
    if (on) useTools.setState({ toolbarOpen: false, fillSignOpen: false, tool: 'select' })
  },
  setTool(tool: ContentTool): void {
    useContentEdit.setState({
      tool,
      selected: null,
      line: null,
      lineFocus: null,
      ...(tool !== 'image' ? { image: null } : {})
    })
  },
  /** Add image: the picture is chosen first, then placed with a click or a drag. */
  placeImage(image: PendingImage): void {
    useContentEdit.setState({ tool: 'image', image, selected: null })
  },
  select(docId: string, page: number, id: number, kind: 'text' | 'image' | 'other' | 'link' = 'text'): void {
    useContentEdit.setState({ selected: { docId, page, id, kind } })
  },
  clear(): void {
    useContentEdit.setState({ selected: null })
  },
  edit(e: TextEditing | null): void {
    useContentEdit.setState({ editing: e })
  },
  editLine(l: LineEditing | null): void {
    useContentEdit.setState({ line: l })
  },
  /** Moves keyboard focus to a line of Edit Text (its page's line group does it when shown). */
  focusLine(t: LineTarget): void {
    useContentEdit.setState((s) => ({ lineFocus: { ...t, seq: (s.lineFocus?.seq ?? 0) + 1 } }))
  },
  markReplaced(docId: string, id: number, note: string): void {
    useContentEdit.setState((s) => ({
      replaced: { ...s.replaced, [docId]: { ...s.replaced[docId], [id]: note } }
    }))
  },
  linkDialog(d: LinkDialogState | null): void {
    useContentEdit.setState({ linkDialog: d })
  },
  setStyle(patch: Partial<TextStyle>): void {
    useContentEdit.setState((s) => ({
      style: { ...s.style, ...patch },
      ...(s.editing ? { editing: { ...s.editing, style: { ...s.editing.style, ...patch } } } : {})
    }))
  }
}

// Opening the Comment or Fill & Sign toolbar leaves Edit Content.
useTools.subscribe((s, prev) => {
  if ((s.toolbarOpen && !prev.toolbarOpen) || (s.fillSignOpen && !prev.fillSignOpen))
    useContentEdit.setState({ on: false, selected: null, editing: null, line: null, lineFocus: null })
})

export function allFamilies(): FontFamily[] {
  return [...BUILT_IN_FAMILIES, ...(useFontFamilies.getState().system ?? [])]
}

/** The font for a style: the family's bold/italic face, or its regular one. */
export function styleFont(style: TextStyle): FontRef {
  const fam = allFamilies().find((f) => f.name === style.family) ?? BUILT_IN_FAMILIES[0]
  if (!fam) return { kind: 'standard', name: 'Helvetica' }
  return familyStyle(fam, style.bold, style.italic)
}

export function specOf(text: string, style: TextStyle): TextBoxSpec {
  return { text, font: styleFont(style), size: style.size, color: style.color, align: style.align }
}

/** The toolbar style of an existing text box. */
export function styleOf(spec: TextBoxSpec): TextStyle {
  const fam = familyOf(spec.font, useFontFamilies.getState().system)
  const key = fontKey(spec.font)
  const is = (r: FontRef | undefined): boolean => r !== undefined && fontKey(r) === key
  return {
    family: fam?.name ?? 'Helvetica',
    bold: !!fam && (is(fam.bold) || is(fam.boldItalic)),
    italic: !!fam && (is(fam.italic) || is(fam.boldItalic)),
    size: spec.size,
    color: spec.color,
    align: spec.align
  }
}

const links = new Map<string, Promise<readonly EditableLink[]>>()

/** A page's links, by page version. */
export function loadEditableLinks(
  render: RenderService,
  docId: string,
  page: number,
  version: number
): Promise<readonly EditableLink[]> {
  const key = `${docId}|${page}|${version}`
  let p = links.get(key)
  if (!p) {
    p = render.host.editableLinks(docId, page).then((r) => (r.ok ? r.value : []))
    links.set(key, p)
    if (links.size > 200) {
      const first = links.keys().next().value
      if (first !== undefined) links.delete(first)
    }
  }
  return p
}

const objects = new Map<string, Promise<readonly ContentObjectInfo[]>>()

/** A page's PaperTidy content, by page version (an edit makes a new version). */
export function loadContentObjects(
  render: RenderService,
  docId: string,
  page: number,
  version: number
): Promise<readonly ContentObjectInfo[]> {
  const key = `${docId}|${page}|${version}`
  let p = objects.get(key)
  if (!p) {
    p = render.host.contentObjects(docId, page).then((r) => (r.ok ? r.value : []))
    objects.set(key, p)
    if (objects.size > 200) {
      const first = objects.keys().next().value
      if (first !== undefined) objects.delete(first)
    }
  }
  return p
}
