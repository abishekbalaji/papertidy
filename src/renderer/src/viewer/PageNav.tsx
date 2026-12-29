import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { pageForInput } from '@shared/pages/page-labels'
import { useLabels } from './labels-store'
import { navigation } from './view-actions'
import { views, type TabView } from './view-store'

/** First / previous / page box / next / last, plus back / forward through view history. */
export function PageNav({ docId, view }: { docId: string; view: TabView }): React.JSX.Element {
  const pageCount = view.sizes.length
  const last = pageCount - 1
  const [draft, setDraft] = useState<string | null>(null)
  // Page labels (M5): the box shows and takes them; the number stays beside it.
  const labels = useLabels((s) => {
    const l = s.byDoc[docId]
    return l?.custom ? l.labels : null
  })
  const shown = labels?.[view.page] ?? String(view.page + 1)
  // Escape blurs the box; the blur must not commit the abandoned draft.
  const cancelled = useRef(false)

  const commit = (): void => {
    if (cancelled.current) {
      cancelled.current = false
      setDraft(null)
      return
    }
    if (draft === null) return
    const target = pageForInput(draft, labels ?? [], pageCount)
    setDraft(null)
    if (target >= 0 && target !== view.page) navigation.goTo(docId, target)
  }

  return (
    <div className="flex items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous view"
        title="Previous view (Alt+Left)"
        disabled={!navigation.canGoBack(docId)}
        onClick={() => {
          navigation.back(docId)
        }}
      >
        <ArrowLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next view"
        title="Next view (Alt+Right)"
        disabled={!navigation.canGoForward(docId)}
        onClick={() => {
          navigation.forward(docId)
        }}
      >
        <ArrowRight />
      </Button>
      <div className="mx-1 h-5 w-px bg-border" />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="First page"
        disabled={view.page === 0}
        onClick={() => {
          navigation.goTo(docId, 0)
        }}
      >
        <ChevronsLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous page"
        disabled={view.page === 0}
        onClick={() => {
          views.jumpTo(docId, view.page - 1)
        }}
      >
        <ChevronLeft />
      </Button>
      <input
        data-testid="page-input"
        aria-label={labels ? 'Page label or number' : 'Page number'}
        title={
          labels
            ? `Page ${shown} (${view.page + 1} of ${pageCount})`
            : `Page ${view.page + 1} of ${pageCount}`
        }
        inputMode={labels ? 'text' : 'numeric'}
        className={cn(
          'h-7 rounded-md border bg-background px-1 text-center text-sm tabular-nums',
          labels ? 'w-16' : 'w-12'
        )}
        value={draft ?? shown}
        onFocus={(e) => {
          setDraft(shown)
          e.target.select()
        }}
        onChange={(e) => {
          setDraft(labels ? e.target.value : e.target.value.replace(/[^\d]/g, ''))
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
      />
      <span
        data-testid="page-indicator"
        className="px-1 text-sm whitespace-nowrap text-muted-foreground tabular-nums"
      >
        <span className={labels ? undefined : 'sr-only'}>{view.page + 1} </span>/ {pageCount}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next page"
        disabled={view.page >= last}
        onClick={() => {
          views.jumpTo(docId, view.page + 1)
        }}
      >
        <ChevronRight />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Last page"
        disabled={view.page >= last}
        onClick={() => {
          navigation.goTo(docId, last)
        }}
      >
        <ChevronsRight />
      </Button>
    </div>
  )
}
