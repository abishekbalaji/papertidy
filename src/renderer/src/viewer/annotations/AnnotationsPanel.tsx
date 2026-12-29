import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnnotInfo } from '@shared/engine-types'
import { isReply } from '@shared/annotations/annot-geometry'
import { typeName } from '@shared/annotations/annot-names'
import { cn } from '@/lib/utils'
import type { RenderService } from '../render-service'
import { pageVersion, useViews, views } from '../view-store'
import { annotSelection, useAnnotSelection } from './annotation-store'

/** Pages indexed per engine call (the index skips pages without /Annots). */
const CHUNK = 50
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * The sidebar's Comments tab (M4): every annotation, grouped by page, with
 * author, date, a snippet and its reply count; filters by type and author;
 * a click jumps there and selects it. Large documents are indexed in
 * chunks; afterwards only pages whose content version changed are re-read.
 */
export function AnnotationsPanel({
  docId,
  render
}: {
  docId: string
  render: RenderService
}): React.JSX.Element {
  const view = useViews((s) => s.views[docId])
  const pageCount = view?.sizes.length ?? 0
  const [byPage, setByPage] = useState<ReadonlyMap<number, { version: number; list: readonly AnnotInfo[] }>>(
    new Map()
  )
  const [indexed, setIndexed] = useState(0)
  const [type, setType] = useState('')
  const [author, setAuthor] = useState('')
  const selection = useAnnotSelection()
  const run = useRef(0)

  // First a full index in chunks; later, re-read just the pages whose version changed.
  useEffect(() => {
    const v = views.get(docId)
    if (!v) return
    const mine = ++run.current
    const stale: number[] = []
    for (let p = 0; p < v.sizes.length; p++) {
      const have = byPage.get(p)
      if (indexed >= v.sizes.length && (!have || have.version !== pageVersion(v, p))) stale.push(p)
    }
    const load = async (): Promise<void> => {
      if (indexed < v.sizes.length) {
        for (let from = indexed; from < v.sizes.length; from += CHUNK) {
          const to = Math.min(v.sizes.length, from + CHUNK)
          const r = await render.host.annotationIndex(docId, from, to)
          if (run.current !== mine) return
          const now = views.get(docId)
          if (!r.ok || !now) return
          setByPage((m) => {
            const next = new Map(m)
            for (let p = from; p < to; p++)
              next.set(p, { version: pageVersion(now, p), list: r.value.filter((a) => a.page === p) })
            return next
          })
          setIndexed(to)
        }
        return
      }
      for (const p of stale) {
        const r = await render.host.pageAnnotations(docId, p)
        if (run.current !== mine) return
        const now = views.get(docId)
        if (!r.ok || !now) return
        setByPage((m) => new Map(m).set(p, { version: pageVersion(now, p), list: r.value }))
      }
    }
    void load()
  }, [docId, render, view?.baseVersion, view?.pageVersions, indexed, byPage])

  const all = useMemo(() => [...byPage.values()].flatMap((e) => e.list), [byPage])
  const replies = useMemo(() => {
    const n = new Map<number, number>()
    for (const a of all)
      if (isReply(a) && a.inReplyTo !== null) n.set(a.inReplyTo, (n.get(a.inReplyTo) ?? 0) + 1)
    return n
  }, [all])
  const top = all.filter((a) => !isReply(a))
  const types = [...new Set(top.map((a) => a.type))].sort()
  const authors = [...new Set(top.map((a) => a.author).filter(Boolean))].sort()
  const shown = top.filter((a) => (!type || a.type === type) && (!author || a.author === author))
  const pages = [...new Set(shown.map((a) => a.page))].sort((a, b) => a - b)

  const go = (a: AnnotInfo): void => {
    views.jumpTo(docId, a.page, a.rect[0], a.rect[1])
    annotSelection.select(docId, a.page, a.id)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="annotations-panel">
      <div className="flex flex-col gap-1.5 border-b p-2">
        <select
          aria-label="Filter by type"
          data-testid="annots-filter-type"
          className="h-7 rounded border bg-background px-1 text-xs"
          value={type}
          onChange={(e) => {
            setType(e.target.value)
          }}
        >
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {typeName(t)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by author"
          data-testid="annots-filter-author"
          className="h-7 rounded border bg-background px-1 text-xs"
          value={author}
          onChange={(e) => {
            setAuthor(e.target.value)
          }}
        >
          <option value="">All authors</option>
          {authors.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <div className="text-xs text-muted-foreground" data-testid="annots-count">
          {indexed < pageCount
            ? `Reading comments… ${Math.round((indexed / Math.max(1, pageCount)) * 100)}%`
            : shown.length === 1
              ? '1 comment'
              : `${shown.length} comments`}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {indexed >= pageCount && shown.length === 0 && (
          <p className="p-3 text-xs text-muted-foreground">
            {top.length === 0 ? 'This document has no comments.' : 'No comments match the filters.'}
          </p>
        )}
        {pages.map((p) => (
          <section key={p}>
            <h3 className="sticky top-0 bg-muted px-2 py-1 text-xs font-medium">Page {p + 1}</h3>
            <ul>
              {shown
                .filter((a) => a.page === p)
                .map((a) => {
                  const on = selection.docId === docId && selection.page === p && selection.ids.includes(a.id)
                  const n = replies.get(a.id) ?? 0
                  return (
                    <li key={a.id}>
                      <button
                        type="button"
                        data-testid="annots-item"
                        data-annot-id={a.id}
                        className={cn(
                          'flex w-full flex-col items-start gap-0.5 px-2 py-1.5 text-left text-xs hover:bg-accent',
                          on && 'bg-accent'
                        )}
                        onClick={() => {
                          go(a)
                        }}
                      >
                        <span className="font-medium">
                          {typeName(a.type)}
                          {a.author ? (
                            <span className="font-normal text-muted-foreground"> · {a.author}</span>
                          ) : null}
                        </span>
                        {a.contents && (
                          <span className="line-clamp-2 text-muted-foreground">{a.contents}</span>
                        )}
                        <span className="text-[11px] text-muted-foreground">
                          {a.modified !== null ? when.format(a.modified) : ''}
                          {n > 0 ? ` · ${n === 1 ? '1 reply' : `${n} replies`}` : ''}
                        </span>
                      </button>
                    </li>
                  )
                })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
