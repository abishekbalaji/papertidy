import { create } from 'zustand'
import type { TextHit, TextSearchOptions } from '@shared/engine-types'
import { comparePos } from '@shared/text/text'
import type { RenderService } from '../render-service'
import { selection, useSelection } from '../selection/selection'
import { useUi } from '../ui-store'
import { views } from '../view-store'
import { revealHit } from '../viewer-debug'

/** Chunks start small (the first touches cold pages) and grow toward this per-chunk time. */
const TARGET_CHUNK_MS = 40
const MIN_CHUNK = 3
const MAX_CHUNK = 50

export interface SearchState {
  readonly open: boolean
  readonly docId: string | null
  readonly query: string
  readonly caseSensitive: boolean
  readonly wholeWord: boolean
  /** All hits found so far, sorted by page then position. */
  readonly hits: readonly TextHit[]
  /** Hit indices per page, for drawing highlights. */
  readonly byPage: ReadonlyMap<number, readonly number[]>
  readonly current: number
  readonly status: 'idle' | 'searching' | 'done'
  readonly pagesSearched: number
  readonly pageCount: number
  /** Bumped by every new search; a running loop stops when it no longer matches. */
  readonly run: number
  /** Bumped by every Find command, so the bar refocuses its box. */
  readonly focusSeq: number
}

export const useSearch = create<SearchState>(() => ({
  open: false,
  docId: null,
  query: '',
  caseSensitive: false,
  wholeWord: false,
  hits: [],
  byPage: new Map(),
  current: -1,
  status: 'idle',
  pagesSearched: 0,
  pageCount: 0,
  run: 0,
  focusSeq: 0
}))

/** Whether a document's matches are highlighted: while the find bar or the sidebar's Search tab is up. */
export function useMatchesShown(docId: string): boolean {
  const panel = useUi((u) => u.sidebarOpen && u.sidebarTab === 'search')
  return useSearch((s) => (s.open || panel) && s.docId === docId)
}

/**
 * Whether the selection is just the highlighted current match (goToHit
 * selects it). Painted over the highlight, the selection's blue would turn
 * its orange brown and the word unreadable.
 */
export function useSelectionIsMatch(docId: string): boolean {
  const shown = useMatchesShown(docId)
  const hit = useSearch((s) => s.hits[s.current])
  useSelection() // re-render when the selection changes
  const range = shown && hit ? selection.range(docId) : null
  if (!range || !hit) return false
  const [start, end] = range
  return (
    comparePos(start, { page: hit.page, ...hit.start }) === 0 &&
    comparePos(end, { page: hit.page, ...hit.end }) === 0
  )
}

function indexByPage(hits: readonly TextHit[]): Map<number, number[]> {
  const m = new Map<number, number[]>()
  hits.forEach((h, i) => {
    const list = m.get(h.page)
    if (list) list.push(i)
    else m.set(h.page, [i])
  })
  return m
}

/** Inserts a chunk's hits (all within one contiguous page range) keeping page order. */
function insertChunk(hits: readonly TextHit[], chunk: readonly TextHit[]): TextHit[] {
  const first = chunk[0]
  if (!first) return [...hits]
  let lo = 0
  let hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((hits[mid]?.page ?? 0) < first.page) lo = mid + 1
    else hi = mid
  }
  return [...hits.slice(0, lo), ...chunk, ...hits.slice(lo)]
}

function goToHit(docId: string, index: number): void {
  const hit = useSearch.getState().hits[index]
  if (!hit) return
  useSearch.setState({ current: index })
  // The found text becomes the selection (Ctrl+C copies it), as in Acrobat.
  selection.set(docId, { page: hit.page, ...hit.start }, { page: hit.page, ...hit.end })
  if (!revealHit(docId, hit.page, hit.quads[0] ?? [])) views.jumpTo(docId, hit.page)
}

export const search = {
  openBar(docId: string): void {
    const s = useSearch.getState()
    // Find in another tab replaces the search there.
    if (s.docId !== null && s.docId !== docId) search.clear()
    useSearch.setState((st) => ({ open: true, docId, focusSeq: st.focusSeq + 1 }))
  },

  /** Hides the find bar. Results stay while the sidebar's Search tab shows them. */
  close(): void {
    const u = useUi.getState()
    if (u.sidebarOpen && u.sidebarTab === 'search') {
      useSearch.setState({ open: false })
      return
    }
    search.clear()
  },

  clear(): void {
    useSearch.setState((s) => ({
      open: false,
      hits: [],
      byPage: new Map(),
      current: -1,
      status: 'idle',
      run: s.run + 1
    }))
  },

  /** Starts (or restarts) a search in a document. Empty queries just clear. */
  async start(
    render: RenderService,
    docId: string,
    query: string,
    opts: TextSearchOptions,
    { quiet = false }: { quiet?: boolean } = {}
  ): Promise<void> {
    const run = useSearch.getState().run + 1
    const pageCount = views.get(docId)?.sizes.length ?? 0
    useSearch.setState({
      docId,
      query,
      caseSensitive: opts.caseSensitive === true,
      wholeWord: opts.wholeWord === true,
      hits: [],
      byPage: new Map(),
      current: -1,
      status: query.trim() ? 'searching' : 'idle',
      pagesSearched: 0,
      pageCount,
      run
    })
    if (!query.trim() || pageCount === 0) return

    // From the current page to the end, then wrap to the start.
    const startPage = views.get(docId)?.page ?? 0
    const ranges: [number, number][] = [
      [startPage, pageCount],
      [0, startPage]
    ]
    let size = MIN_CHUNK
    for (const [rFrom, rTo] of ranges) {
      for (let from = rFrom; from < rTo;) {
        const to = Math.min(rTo, from + size)
        const t0 = performance.now()
        const r = await render.host.searchText(docId, query, opts, from, to)
        if (useSearch.getState().run !== run) return // cancelled or superseded
        if (!r.ok) {
          useSearch.setState({ status: 'done' })
          return
        }
        const ms = performance.now() - t0
        size = Math.max(
          MIN_CHUNK,
          Math.min(MAX_CHUNK, Math.round((size * TARGET_CHUNK_MS) / Math.max(1, ms)))
        )
        const s = useSearch.getState()
        const hits = r.value.length > 0 ? insertChunk(s.hits, r.value) : s.hits
        useSearch.setState({ hits, byPage: indexByPage(hits), pagesSearched: s.pagesSearched + (to - from) })
        // Jump to the first match at or after where the reader is.
        if (!quiet && useSearch.getState().current < 0 && r.value.length > 0) {
          const idx = hits.findIndex((h) => h.page >= startPage)
          goToHit(docId, idx >= 0 ? idx : 0)
        }
        from = to
      }
    }
    if (useSearch.getState().run === run) useSearch.setState({ status: 'done' })
  },

  next(delta: 1 | -1): void {
    const { hits, current, docId } = useSearch.getState()
    if (!docId || hits.length === 0) return
    goToHit(docId, (current + delta + hits.length) % hits.length)
  },

  goTo(index: number): void {
    const { docId } = useSearch.getState()
    if (docId) goToHit(docId, index)
  },

  /**
   * The document changed (hit positions may have moved): searches again
   * without moving the view, then keeps the current match number.
   */
  async refresh(render: RenderService, docId: string): Promise<void> {
    const s = useSearch.getState()
    if (s.docId !== docId || !s.query.trim() || s.status === 'idle') return
    const keep = s.current
    await search.start(
      render,
      docId,
      s.query,
      { caseSensitive: s.caseSensitive, wholeWord: s.wholeWord },
      { quiet: true }
    )
    const after = useSearch.getState()
    if (after.status === 'done' && after.docId === docId && keep >= 0 && after.hits.length > 0) {
      useSearch.setState({ current: Math.min(keep, after.hits.length - 1) })
    }
  },

  forgetDoc(docId: string): void {
    if (useSearch.getState().docId === docId) search.clear()
  }
}
