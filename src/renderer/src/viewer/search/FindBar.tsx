import { useEffect, useRef, useState } from 'react'
import { CaseSensitive, ChevronDown, ChevronUp, Search, WholeWord, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { RenderService } from '../render-service'
import { search, useSearch } from './search'

const DEBOUNCE_MS = 200

/** Ctrl+F find bar: incremental, streaming count, next/previous, case and whole-word toggles. */
export function FindBar({
  docId,
  render
}: {
  docId: string
  render: RenderService
}): React.JSX.Element | null {
  const s = useSearch()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(s.query)
  const timer = useRef<number | undefined>(undefined)
  const open = s.open && s.docId === docId

  // Focus (and select) the box whenever Find is invoked.
  useEffect(() => {
    if (!open) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [open, s.focusSeq])

  if (!open) return null

  const restart = (q: string, caseSensitive: boolean, wholeWord: boolean): void => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      void search.start(render, docId, q, { caseSensitive, wholeWord })
    }, DEBOUNCE_MS)
  }

  const count =
    s.query.trim() === ''
      ? ''
      : s.hits.length === 0
        ? s.status === 'searching'
          ? 'Searching…'
          : 'No matches'
        : `${s.current + 1} of ${s.hits.length}${s.status === 'searching' ? '…' : ''}`
  const progress =
    s.status === 'searching' && s.pageCount > 0 ? Math.round((s.pagesSearched / s.pageCount) * 100) : null

  return (
    <div
      role="search"
      data-testid="find-bar"
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-background px-2 text-sm"
    >
      <Search className="size-4 text-muted-foreground" aria-hidden />
      <input
        ref={inputRef}
        data-testid="find-input"
        aria-label="Find in document"
        placeholder="Find in document"
        className="h-7 w-64 rounded-md border bg-background px-2"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          restart(e.target.value, s.caseSensitive, s.wholeWord)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            search.next(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            search.close()
          }
        }}
      />
      <Toggle
        label="Match case"
        active={s.caseSensitive}
        testId="find-case"
        onClick={() => {
          void search.start(render, docId, query, { caseSensitive: !s.caseSensitive, wholeWord: s.wholeWord })
        }}
      >
        <CaseSensitive />
      </Toggle>
      <Toggle
        label="Whole words"
        active={s.wholeWord}
        testId="find-word"
        onClick={() => {
          void search.start(render, docId, query, { caseSensitive: s.caseSensitive, wholeWord: !s.wholeWord })
        }}
      >
        <WholeWord />
      </Toggle>
      <span
        data-testid="find-count"
        className="min-w-28 px-2 text-muted-foreground tabular-nums"
        aria-live="polite"
      >
        {count}
      </span>
      {progress !== null && (
        <span className="text-xs text-muted-foreground tabular-nums" data-testid="find-progress">
          {progress}%
        </span>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous match"
        title="Previous match (Shift+F3)"
        disabled={s.hits.length === 0}
        onClick={() => {
          search.next(-1)
        }}
      >
        <ChevronUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next match"
        title="Next match (F3)"
        disabled={s.hits.length === 0}
        onClick={() => {
          search.next(1)
        }}
      >
        <ChevronDown />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close find"
        onClick={() => {
          search.close()
        }}
      >
        <X />
      </Button>
    </div>
  )
}

function Toggle({
  label,
  active,
  testId,
  onClick,
  children
}: {
  label: string
  active: boolean
  testId: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={active}
      title={label}
      data-testid={testId}
      className={cn(active && 'bg-accent text-accent-foreground')}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
