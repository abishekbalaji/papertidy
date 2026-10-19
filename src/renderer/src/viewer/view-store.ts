import { create } from 'zustand'
import type { PageSize } from '@shared/engine-types'
import { DEFAULT_LAYOUT, type LayoutOptions } from './core/layout'

export type ZoomMode = 'custom' | 'fit-width' | 'fit-page'

/** Per-tab viewer state. Tab id = engine docId. */
export interface TabView {
  readonly sizes: readonly PageSize[]
  readonly layout: LayoutOptions
  readonly zoomMode: ZoomMode
  /** Current page (0-based), as last reported by the viewer or set by navigation. */
  readonly page: number
  /** A pending jump the viewer should perform: page plus optional page-space point. */
  readonly jump: {
    readonly page: number
    readonly x: number | null
    readonly y: number | null
    readonly seq: number
  } | null
}

interface ViewsState {
  readonly views: Readonly<Record<string, TabView>>
}

export const useViews = create<ViewsState>(() => ({ views: {} }))

let jumpSeq = 1

export const views = {
  get(id: string): TabView | undefined {
    return useViews.getState().views[id]
  },
  init(
    id: string,
    sizes: readonly PageSize[],
    initial: Partial<Pick<TabView, 'layout' | 'zoomMode' | 'page'>> = {}
  ): void {
    const page = Math.min(Math.max(0, initial.page ?? 0), Math.max(0, sizes.length - 1))
    const view: TabView = {
      sizes,
      layout: initial.layout ?? DEFAULT_LAYOUT,
      zoomMode: initial.zoomMode ?? 'fit-width',
      page,
      // Always jump once, so the first page is centred horizontally in wide layouts.
      jump: { page, x: null, y: null, seq: jumpSeq++ }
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
  /** Ask the viewer to scroll to a page (and optionally a page-space point). */
  jumpTo(id: string, page: number, x: number | null = null, y: number | null = null): void {
    const v = useViews.getState().views[id]
    if (!v) return
    const p = Math.min(Math.max(0, page), v.sizes.length - 1)
    views.patch(id, { page: p, jump: { page: p, x, y, seq: jumpSeq++ } })
  },
  remove(id: string): void {
    useViews.setState((s) => ({
      views: Object.fromEntries(Object.entries(s.views).filter(([k]) => k !== id))
    }))
  }
}
