import { create } from 'zustand'
import { newIndexOf } from '@shared/pages/page-order'

/**
 * The page organizer (M5): which tab shows it, the selected pages and the
 * thumbnail size. Selection is per document and follows pages through page
 * operations, undo and redo (`pagesMoved`).
 */
interface OrganizerState {
  /** Documents whose pane shows the organizer instead of the page view. */
  readonly open: Readonly<Record<string, boolean>>
  readonly docId: string | null
  /** Selected pages, ascending. */
  readonly pages: readonly number[]
  /** Where Shift+click and Shift+arrows extend from. */
  readonly anchor: number
  /** Keyboard focus (the page arrows move from). */
  readonly focus: number
  /** Thumbnail width in CSS px. */
  readonly size: number
  /** A page dialog that is open (Move Pages, Insert Blank Pages, Insert from File). */
  readonly dialog: OpenDialog | null
}

export type PageDialog = 'move' | 'insertBlank' | 'extract' | 'split' | 'resize' | 'nup' | 'labels'

/** A PDF to take pages from (insert from file), read but not yet inserted. */
export interface PendingSource {
  readonly name: string
  readonly bytes: Uint8Array
  /** Null while it still needs its password. */
  readonly pageCount: number | null
  /** Where to insert, when already chosen (a drop on the grid). */
  readonly at: number | null
}

/** A crop box drawn on a page (page space), for the Crop dialog to start from. */
export interface DrawnCrop {
  readonly page: number
  readonly rect: readonly [number, number, number, number]
}

export type OpenDialog =
  | { readonly kind: PageDialog; readonly docId: string }
  | { readonly kind: 'insertFile'; readonly docId: string; readonly source: PendingSource }
  | { readonly kind: 'crop'; readonly docId: string; readonly drawn: DrawnCrop | null }

export const ORGANIZER_SIZES = { min: 80, max: 320, initial: 150 } as const

export const useOrganizer = create<OrganizerState>(() => ({
  open: {},
  docId: null,
  pages: [],
  anchor: 0,
  focus: 0,
  size: ORGANIZER_SIZES.initial,
  dialog: null
}))

const sorted = (pages: Iterable<number>): number[] => [...new Set(pages)].sort((a, b) => a - b)

export const organizer = {
  isOpen(docId: string): boolean {
    return useOrganizer.getState().open[docId] === true
  },
  setOpen(docId: string, open: boolean, page = 0): void {
    useOrganizer.setState((s) => ({
      open: { ...s.open, [docId]: open },
      ...(open ? { docId, pages: [page], anchor: page, focus: page } : {})
    }))
  },
  toggle(docId: string, page = 0): void {
    organizer.setOpen(docId, !organizer.isOpen(docId), page)
  },
  /** The selection of `docId` (empty if another document's pages are selected). */
  selected(docId: string): readonly number[] {
    const s = useOrganizer.getState()
    return s.docId === docId ? s.pages : []
  },
  /** Click: one page; Ctrl/Cmd: toggle it; Shift: the range from the anchor. */
  click(docId: string, page: number, mods: { readonly toggle: boolean; readonly range: boolean }): void {
    const s = useOrganizer.getState()
    const same = s.docId === docId
    if (mods.range && same) {
      const [a, b] = s.anchor <= page ? [s.anchor, page] : [page, s.anchor]
      const span = Array.from({ length: b - a + 1 }, (_, i) => a + i)
      useOrganizer.setState({ pages: sorted(mods.toggle ? [...s.pages, ...span] : span), focus: page })
      return
    }
    if (mods.toggle && same) {
      const pages = s.pages.includes(page) ? s.pages.filter((p) => p !== page) : sorted([...s.pages, page])
      useOrganizer.setState({ pages, anchor: page, focus: page })
      return
    }
    useOrganizer.setState({ docId, pages: [page], anchor: page, focus: page })
  },
  select(docId: string, pages: Iterable<number>, focus?: number): void {
    const list = sorted(pages)
    const f = focus ?? list[0] ?? 0
    useOrganizer.setState({ docId, pages: list, anchor: f, focus: f })
  },
  selectAll(docId: string, count: number): void {
    useOrganizer.setState((s) => ({
      docId,
      pages: Array.from({ length: count }, (_, i) => i),
      anchor: 0,
      focus: s.docId === docId ? s.focus : 0
    }))
  },
  clear(docId: string): void {
    if (useOrganizer.getState().docId === docId) useOrganizer.setState({ pages: [] })
  },
  /** Arrow keys: move the focus by `delta` pages; with `extend`, the selection grows from the anchor. */
  moveFocus(docId: string, delta: number, count: number, extend: boolean): void {
    const s = useOrganizer.getState()
    const from = s.docId === docId ? s.focus : 0
    const to = Math.min(count - 1, Math.max(0, from + delta))
    if (extend && s.docId === docId) {
      const [a, b] = s.anchor <= to ? [s.anchor, to] : [to, s.anchor]
      useOrganizer.setState({ pages: Array.from({ length: b - a + 1 }, (_, i) => a + i), focus: to })
    } else {
      useOrganizer.setState({ docId, pages: [to], anchor: to, focus: to })
    }
  },
  setSize(size: number): void {
    const s = Math.round(Math.min(ORGANIZER_SIZES.max, Math.max(ORGANIZER_SIZES.min, size)))
    useOrganizer.setState({ size: s })
  },
  /** Pages were added, removed or moved: the selection follows its pages. */
  pagesMoved(docId: string, order: readonly number[]): void {
    const s = useOrganizer.getState()
    if (s.docId !== docId) return
    const pages = sorted(s.pages.map((p) => newIndexOf(order, p)).filter((p) => p >= 0))
    const clamp = (p: number): number => Math.min(Math.max(0, order.length - 1), Math.max(0, p))
    const focus = newIndexOf(order, s.focus)
    const anchor = newIndexOf(order, s.anchor)
    useOrganizer.setState({
      pages,
      focus: clamp(focus >= 0 ? focus : (pages[0] ?? s.focus)),
      anchor: clamp(anchor >= 0 ? anchor : (pages[0] ?? s.anchor))
    })
  },
  openDialog(kind: PageDialog, docId: string): void {
    useOrganizer.setState({ dialog: { kind, docId } })
  },
  openSourceDialog(docId: string, source: PendingSource): void {
    useOrganizer.setState({ dialog: { kind: 'insertFile', docId, source } })
  },
  openCropDialog(docId: string, drawn: DrawnCrop | null = null): void {
    useOrganizer.setState({ dialog: { kind: 'crop', docId, drawn } })
  },
  closeDialog(): void {
    useOrganizer.setState({ dialog: null })
  },
  forgetDoc(docId: string): void {
    useOrganizer.setState((s) => {
      const open = Object.fromEntries(Object.entries(s.open).filter(([k]) => k !== docId))
      return s.docId === docId ? { open, docId: null, pages: [] } : { open }
    })
  }
}
