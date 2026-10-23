import { create } from 'zustand'
import type { ContentObjectInfo, TextBoxSpec } from '@shared/engine-types'
import { familyStyle, fontKey, type FontFamily, type FontRef } from '@shared/fonts'
import type { TextAlign } from '@shared/text-layout'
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

export type ContentTool = 'select' | 'text'

/** A text box being typed into: a new one (id null) or one Folio added before. */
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
}

interface ContentEditState {
  /** View > Edit Content (M8). */
  readonly on: boolean
  readonly tool: ContentTool
  readonly selected: { readonly docId: string; readonly page: number; readonly id: number } | null
  readonly editing: TextEditing | null
  readonly style: TextStyle
}

export const useContentEdit = create<ContentEditState>(() => ({
  on: false,
  tool: 'select',
  selected: null,
  editing: null,
  style: { family: 'Helvetica', bold: false, italic: false, size: 12, color: [0, 0, 0], align: 'left' }
}))

export const contentEdit = {
  get: (): ContentEditState => useContentEdit.getState(),
  toggle(): void {
    const on = !useContentEdit.getState().on
    useContentEdit.setState({ on, tool: 'select', selected: null, editing: null })
    // One editing mode at a time: comments and Fill & Sign close.
    if (on) useTools.setState({ toolbarOpen: false, fillSignOpen: false, tool: 'select' })
  },
  setTool(tool: ContentTool): void {
    useContentEdit.setState({ tool, selected: null })
  },
  select(docId: string, page: number, id: number): void {
    useContentEdit.setState({ selected: { docId, page, id } })
  },
  clear(): void {
    useContentEdit.setState({ selected: null })
  },
  edit(e: TextEditing | null): void {
    useContentEdit.setState({ editing: e })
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
    useContentEdit.setState({ on: false, selected: null, editing: null })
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

const objects = new Map<string, Promise<readonly ContentObjectInfo[]>>()

/** A page's Folio content, by page version (an edit makes a new version). */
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
