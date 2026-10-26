import { useEffect, useMemo } from 'react'
import { X } from 'lucide-react'
import type { MarkInfo } from '@shared/engine-types'
import { Button } from '@/components/ui/button'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import { useViews, views } from '../view-store'
import { marks, redact, useMarks, useRedact } from './redact-store'

/** Keeps the document's marks current (re-read when it changes). */
export function useDocumentMarks(host: EngineHost, docId: string): readonly MarkInfo[] | null {
  const version = useViews((s) => s.views[docId]?.version ?? 0)
  const list = useMarks((s) => s.byDoc[docId] ?? null)
  useEffect(() => {
    let live = true
    void host.redactionMarks(docId).then((r) => {
      if (live && r.ok) marks.set(docId, r.value)
    })
    return () => {
      live = false
    }
  }, [host, docId, version])
  return list
}

const FILLS: readonly { readonly name: string; readonly color: readonly [number, number, number] }[] = [
  { name: 'Black', color: [0, 0, 0] },
  { name: 'White', color: [1, 1, 1] },
  { name: 'Grey', color: [0.5, 0.5, 0.5] },
  { name: 'Red', color: [0.8, 0, 0] }
]

/** How applied marks look: the fill colour and an optional label (the preview and Apply use them). */
function Look(): React.JSX.Element {
  const options = useRedact((s) => s.options)
  return (
    <div className="flex items-center gap-1.5 text-xs" data-testid="marks-look">
      <span className="text-muted-foreground">Fill</span>
      {FILLS.map((f) => {
        const on = f.color.every((v, i) => Math.abs(v - (options.fill[i] ?? 0)) < 0.01)
        return (
          <button
            key={f.name}
            type="button"
            title={f.name}
            aria-label={`${f.name} fill`}
            aria-pressed={on}
            data-testid={`fill-${f.name.toLowerCase()}`}
            className={`size-5 rounded border ${on ? 'ring-2 ring-ring ring-offset-1' : ''}`}
            style={{ background: `rgb(${f.color.map((v) => Math.round(v * 255)).join(' ')})` }}
            onClick={() => {
              redact.setOptions({ fill: f.color })
            }}
          />
        )
      })}
      <input
        aria-label="Label in each box"
        data-testid="marks-label"
        placeholder="Label (optional)"
        maxLength={40}
        className="h-6 min-w-0 flex-1 rounded border bg-background px-1.5"
        value={options.label ?? ''}
        onChange={(e) => {
          redact.setOptions({ label: e.target.value || null })
        }}
      />
    </div>
  )
}

const describe = (m: MarkInfo): string => (m.wholePage ? 'Whole page' : m.text || 'Area (no text)')

/**
 * The marks, for review (M10): each one with what it covers; keep it, or
 * remove it (undoable). Preview shows the pages as they will look.
 */
export function MarksReview({
  docId,
  host,
  commands
}: {
  docId: string
  host: EngineHost
  commands: CommandBus
}): React.JSX.Element {
  const list = useDocumentMarks(host, docId)
  const preview = useRedact((s) => s.preview)
  const byPage = useMemo(() => {
    const m = new Map<number, MarkInfo[]>()
    for (const x of list ?? []) m.set(x.page, [...(m.get(x.page) ?? []), x])
    return [...m.entries()]
  }, [list])
  const remove = (items: readonly MarkInfo[]): void => {
    const pages = new Map<number, number[]>()
    for (const m of items) pages.set(m.page, [...(pages.get(m.page) ?? []), m.id])
    void commands.run(docId, {
      kind: 'removeRedactions',
      items: [...pages.entries()].map(([page, ids]) => ({ page, ids }))
    })
  }
  const count = list?.length ?? 0
  return (
    <section className="flex flex-col gap-1.5" data-testid="marks-review">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-medium" data-testid="marks-count">
          Marks ({count})
        </h2>
        <label className="flex items-center gap-1 text-xs">
          <input
            type="checkbox"
            data-testid="marks-preview"
            checked={preview}
            onChange={(e) => {
              redact.setPreview(e.target.checked)
            }}
          />
          Preview
        </label>
        {count > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-xs"
            data-testid="marks-remove-all"
            onClick={() => {
              remove(list ?? [])
            }}
          >
            Remove all
          </Button>
        )}
      </div>
      <Look />
      {count === 0 && (
        <p className="text-xs text-muted-foreground" data-testid="marks-none">
          No marks yet. Select text, drag a box, mark pages, or search.
        </p>
      )}
      <ul className="flex flex-col text-xs">
        {byPage.map(([page, items]) => (
          <li key={page}>
            <div className="py-0.5 font-medium text-muted-foreground">Page {page + 1}</div>
            <ul>
              {items.map((m) => (
                <li
                  key={m.id}
                  className="group flex items-center gap-1 rounded px-1 hover:bg-muted"
                  data-testid="mark-row"
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate py-0.5 text-left"
                    title={describe(m)}
                    onClick={() => {
                      const b = m.boxes[0]
                      views.jumpTo(docId, m.page, b?.[0] ?? null, b?.[1] ?? null)
                    }}
                  >
                    {m.text ? (
                      <span className="rounded-sm bg-red-100 px-0.5 dark:bg-red-950">{m.text}</span>
                    ) : (
                      <em>{describe(m)}</em>
                    )}
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={`Remove the mark “${describe(m)}”`}
                    data-testid="mark-remove"
                    onClick={() => {
                      remove([m])
                    }}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}
