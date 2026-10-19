import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { RenderService } from '../render-service'
import { navigation } from '../view-actions'
import { search, useSearch } from './search'

const HEADER_H = 26
const HIT_H = 48

type Row = { kind: 'page'; page: number; top: number } | { kind: 'hit'; index: number; top: number }

/** Sidebar search: its own query box and a virtualized result list with snippets. */
export function SearchPanel({ docId, render }: { docId: string; render: RenderService }): React.JSX.Element {
  const s = useSearch()
  const mine = s.docId === docId
  const [query, setQuery] = useState(mine ? s.query : '')
  const timer = useRef<number | undefined>(undefined)
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(400)

  const hits = useMemo(() => (mine ? s.hits : []), [mine, s.hits])
  const rows = useMemo(() => {
    const out: Row[] = []
    let top = 0
    let lastPage = -1
    hits.forEach((h, index) => {
      if (h.page !== lastPage) {
        out.push({ kind: 'page', page: h.page, top })
        top += HEADER_H
        lastPage = h.page
      }
      out.push({ kind: 'hit', index, top })
      top += HIT_H
    })
    return { out, total: top }
  }, [hits])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setHeight(el.clientHeight)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
    }
  }, [])

  const visible = rows.out.filter(
    (r) => r.top + HIT_H >= scrollTop - 200 && r.top <= scrollTop + height + 200
  )

  const run = (q: string, caseSensitive: boolean, wholeWord: boolean, delay: number): void => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      void search.start(render, docId, q, { caseSensitive, wholeWord })
    }, delay)
  }

  const summary =
    !mine || s.query.trim() === ''
      ? ''
      : s.status === 'searching'
        ? `${hits.length} results so far…`
        : hits.length === 0
          ? 'No matches'
          : `${hits.length} result${hits.length === 1 ? '' : 's'}`

  return (
    <div data-testid="search-panel" className="flex h-full flex-col">
      <div className="flex flex-col gap-2 border-b p-2">
        <input
          data-testid="search-panel-input"
          aria-label="Search document"
          placeholder="Search document"
          className="h-7 w-full rounded-md border bg-background px-2 text-sm"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            run(e.target.value, s.caseSensitive, s.wholeWord, 250)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') run(query, s.caseSensitive, s.wholeWord, 0)
          }}
        />
        <div className="flex gap-3 text-xs text-muted-foreground">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={s.caseSensitive}
              onChange={(e) => {
                run(query, e.target.checked, s.wholeWord, 0)
              }}
            />
            Match case
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={s.wholeWord}
              onChange={(e) => {
                run(query, s.caseSensitive, e.target.checked, 0)
              }}
            />
            Whole words
          </label>
        </div>
        <p data-testid="search-panel-summary" className="text-xs text-muted-foreground" aria-live="polite">
          {summary}
        </p>
      </div>
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          setScrollTop(e.currentTarget.scrollTop)
        }}
      >
        <div style={{ height: rows.total, position: 'relative' }}>
          {visible.map((r) =>
            r.kind === 'page' ? (
              <div
                key={`p${r.page}`}
                className="absolute inset-x-0 px-2 pt-2 text-xs font-medium text-muted-foreground"
                style={{ top: r.top, height: HEADER_H }}
              >
                Page {r.page + 1}
              </div>
            ) : (
              <HitRow
                key={`h${r.index}`}
                index={r.index}
                top={r.top}
                current={r.index === s.current}
                docId={docId}
              />
            )
          )}
        </div>
      </div>
    </div>
  )
}

function HitRow({
  index,
  top,
  current,
  docId
}: {
  index: number
  top: number
  current: boolean
  docId: string
}): React.JSX.Element | null {
  const hit = useSearch((s) => s.hits[index])
  if (!hit) return null
  return (
    <button
      type="button"
      data-testid="search-result"
      data-index={index}
      aria-current={current ? 'true' : undefined}
      className={cn(
        'absolute inset-x-1 overflow-hidden rounded px-2 py-1 text-left text-xs leading-snug hover:bg-accent',
        current && 'bg-accent'
      )}
      style={{ top, height: HIT_H - 4 }}
      onClick={() => {
        navigation.remember(docId)
        search.goTo(index)
      }}
    >
      <span className="line-clamp-2 text-muted-foreground">
        {hit.snippet.before}
        <mark className="rounded-sm bg-yellow-300/70 px-0.5 font-semibold text-foreground">
          {hit.snippet.match}
        </mark>
        {hit.snippet.after}
      </span>
    </button>
  )
}
