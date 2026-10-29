import { create } from 'zustand'
import type { PageChange, PageSize } from '@shared/engine-types'
import { DEFAULT_LAYOUT, clampZoom, type LayoutOptions } from './core/layout'

export type ZoomMode = 'custom' | 'fit-width' | 'fit-page'

/** Per-tab viewer state. Tab id = engine docId. */
export interface TabView {
  readonly sizes: readonly PageSize[]
  /** Document version (bumped by every edit, undo and redo). */
  readonly version: number
  /** Version of pages changed only by page-level edits since the last document-wide change. */
  readonly baseVersion: number
  /** Pages changed individually since then (annotations, rotation): their content version. */
  readonly pageVersions: Readonly<Record<number, number>>
  /**
   * Bumped when pages were added, removed or moved, or the document was
   * reloaded: the outline and page labels may have changed (M5).
   */
  readonly structure: number
  readonly layout: LayoutOptions
  readonly zoomMode: ZoomMode
  /** Current page (0-based), as last reported by the viewer or set by navigation. */
  readonly page: number
  /** A pending jump the viewer should perform: page plus optional page-space point. */
  readonly jump: {
    readonly page: number
    readonly x: number | null
    readonly y: number | null
    /** Alternative to x/y: how far down the page the viewport top should be (0..1). */
    readonly fraction: number | null
    readonly seq: number
  } | null
}

interface ViewsState {
  readonly views: Readonly<Record<string, TabView>>
}

export const useViews = create<ViewsState>(() => ({ views: {} }))

let jumpSeq = 1

/**
 * Where the next zoom change should be anchored (viewport coords), consumed
 * by the viewer. Kept outside React state: it's a one-shot hint.
 */
const pendingAnchors = new Map<string, { x: number; y: number }>()

export function takeZoomAnchor(id: string): { x: number; y: number } | null {
  const a = pendingAnchors.get(id) ?? null
  pendingAnchors.delete(id)
  return a
}

export const views = {
  get(id: string): TabView | undefined {
    return useViews.getState().views[id]
  },
  init(
    id: string,
    sizes: readonly PageSize[],
    initial: Partial<Pick<TabView, 'layout' | 'zoomMode' | 'page' | 'version'>> = {}
  ): void {
    const page = Math.min(Math.max(0, initial.page ?? 0), Math.max(0, sizes.length - 1))
    const view: TabView = {
      sizes,
      version: initial.version ?? 1,
      baseVersion: initial.version ?? 1,
      pageVersions: {},
      structure: 0,
      layout: initial.layout ?? DEFAULT_LAYOUT,
      zoomMode: initial.zoomMode ?? 'fit-width',
      page,
      // Always jump once, so the first page is centred horizontally in wide layouts.
      jump: { page, x: null, y: null, fraction: null, seq: jumpSeq++ }
    }
    useViews.setState((s) => ({ views: { ...s.views, [id]: view } }))
  },
  patch(id: string, patch: Partial<TabView>): void {
    useViews.setState((s) => {
      const v = s.views[id]
      return v ? { views: { ...s.views, [id]: { ...v, ...patch } } } : s
    })
  },
  patchLayout(id: string, patch: Partial<LayoutOptions>): void {
    const v = useViews.getState().views[id]
    if (v) views.patch(id, { layout: { ...v.layout, ...patch } })
  },
  /**
   * A new document version: the changed pages (or all) get it as their
   * content version, which is what render keys use; sizes come along
   * (rotation changes them).
   */
  setVersion(id: string, version: number, sizes: readonly PageSize[], change: PageChange): void {
    const v = useViews.getState().views[id]
    if (!v) return
    const page = Math.min(v.page, Math.max(0, sizes.length - 1))
    // After a page operation every page carries the new version: the render
    // cache moved the current bitmaps there (RenderService.pagesMoved).
    if (change.labels || change.structure) {
      views.patch(id, { version, sizes, page, structure: v.structure + 1 })
      return
    }
    if (change.pages === 'all' || change.order) {
      const structure = v.structure + 1
      views.patch(id, { version, sizes, page, baseVersion: version, pageVersions: {}, structure })
      return
    }
    const pageVersions = { ...v.pageVersions }
    for (const p of change.pages) pageVersions[p] = version
    views.patch(id, { version, sizes, page, pageVersions })
  },
  /** Ask the viewer to scroll to a page (and optionally a page-space point). */
  jumpTo(
    id: string,
    page: number,
    x: number | null = null,
    y: number | null = null,
    fraction: number | null = null
  ): void {
    const v = useViews.getState().views[id]
    if (!v) return
    const p = Math.min(Math.max(0, page), v.sizes.length - 1)
    views.patch(id, { page: p, jump: { page: p, x, y, fraction, seq: jumpSeq++ } })
  },
  /** Sets a custom zoom, optionally anchored at a viewport point (default: the centre). */
  setZoom(id: string, zoom: number, anchor?: { x: number; y: number }): void {
    const v = useViews.getState().views[id]
    if (!v) return
    if (anchor) pendingAnchors.set(id, anchor)
    else pendingAnchors.delete(id)
    views.patch(id, { zoomMode: 'custom', layout: { ...v.layout, zoom: clampZoom(zoom) } })
  },
  setZoomMode(id: string, mode: ZoomMode): void {
    views.patch(id, { zoomMode: mode })
  },
  remove(id: string): void {
    useViews.setState((s) => ({
      views: Object.fromEntries(Object.entries(s.views).filter(([k]) => k !== id))
    }))
  }
}

/** Content version of one page: what its render keys use. */
export function pageVersion(v: Pick<TabView, 'baseVersion' | 'pageVersions'>, page: number): number {
  return v.pageVersions[page] ?? v.baseVersion
}
