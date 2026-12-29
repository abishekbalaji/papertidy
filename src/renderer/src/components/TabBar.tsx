import { useState } from 'react'
import { FileText, Lock, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { TabContextMenu } from '../viewer/context/menus'
import type { UnsavedGuard } from '../state/unsaved'
import { useEditState } from '../state/edits'
import { type DocumentController, type Tab } from '../state/documents'

export function TabBar({
  tabs,
  activeId,
  docs,
  unsaved
}: {
  tabs: readonly Tab[]
  activeId: string | null
  docs: DocumentController
  unsaved: UnsavedGuard
}): React.JSX.Element {
  // Where a dragged tab would land (M19): before this index.
  const [dropAt, setDropAt] = useState<number | null>(null)
  const over = (e: React.DragEvent, i: number): void => {
    if (!e.dataTransfer.types.includes(TAB_DRAG)) return
    e.preventDefault()
    e.stopPropagation()
    const r = e.currentTarget.getBoundingClientRect()
    setDropAt(e.clientX < r.left + r.width / 2 ? i : i + 1)
  }
  const drop = (e: React.DragEvent): void => {
    const id = e.dataTransfer.getData(TAB_DRAG)
    if (!id) return
    e.preventDefault()
    e.stopPropagation()
    const from = tabs.findIndex((t) => t.id === id)
    if (dropAt !== null && from >= 0) docs.move(id, dropAt > from ? dropAt - 1 : dropAt)
    setDropAt(null)
  }
  return (
    <nav
      className="flex h-10 shrink-0 items-end gap-1 overflow-x-auto border-b bg-muted px-2"
      role="tablist"
      aria-label="Open documents"
      onKeyDown={(e) => {
        // One tab stop; arrows, Home and End move between tabs (and open them).
        const at = tabs.findIndex((t) => t.id === activeId)
        if (
          e.key === 'Delete' &&
          activeId &&
          e.target instanceof HTMLElement &&
          e.target.getAttribute('role') === 'tab'
        ) {
          e.preventDefault()
          void unsaved.closeTab(activeId)
          return
        }
        const to =
          e.key === 'ArrowRight'
            ? at + 1
            : e.key === 'ArrowLeft'
              ? at - 1
              : e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? tabs.length - 1
                  : null
        if (to === null || !(e.target instanceof HTMLElement) || e.target.getAttribute('role') !== 'tab')
          return
        const next = tabs[(to + tabs.length) % tabs.length]
        if (!next) return
        e.preventDefault()
        docs.activate(next.id)
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[role="tab"][data-doc-id="${next.id}"]`)?.focus()
        })
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDropAt(null)
      }}
      onDrop={drop}
    >
      {tabs.map((t, i) => (
        <TabContextMenu key={t.id} tab={t} tabs={tabs} unsaved={unsaved}>
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(TAB_DRAG, t.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              over(e, i)
            }}
            onDragEnd={() => {
              setDropAt(null)
            }}
            className={cn(
              'group flex h-8 max-w-56 shrink-0 items-center rounded-t-md border border-b-0 text-sm',
              dropAt === i && 'shadow-[inset_3px_0_0_var(--color-ring)]',
              dropAt === i + 1 && i === tabs.length - 1 && 'shadow-[inset_-3px_0_0_var(--color-ring)]',
              t.id === activeId ? 'bg-background' : 'bg-muted text-muted-foreground hover:bg-background/60'
            )}
          >
            {/* The tab itself; its close button sits beside it, not inside (one control each). */}
            <div
              role="tab"
              data-testid="tab"
              data-doc-id={t.id}
              aria-selected={t.id === activeId}
              tabIndex={t.id === activeId ? 0 : -1}
              title={t.untitled ? `${t.handle.name} (not saved yet)` : t.handle.path}
              className="flex h-full min-w-0 cursor-default items-center gap-2 rounded-t-md pr-1 pl-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onMouseDown={(e) => {
                if (e.button === 1) void unsaved.closeTab(t.id)
                else docs.activate(t.id)
              }}
            >
              {t.status.kind === 'password' ? (
                <Lock className="size-3.5 shrink-0" aria-label="Locked" />
              ) : t.status.kind === 'error' ? (
                <TriangleAlert className="size-3.5 shrink-0 text-destructive" aria-label="Error" />
              ) : (
                <FileText className="size-3.5 shrink-0" aria-hidden />
              )}
              <span className={cn('truncate', t.untitled && 'italic')}>{t.handle.name}</span>
              <DirtyDot tabId={t.id} ready={t.status.kind === 'ready'} />
            </div>
            {/* A mouse target: keyboards close the focused tab with Delete (or Ctrl/Cmd+W), and a
              tablist may only hold tabs. */}
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              className="mr-2 rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              aria-label={`Close ${t.handle.name}`}
              onMouseDown={(e) => {
                e.stopPropagation()
              }}
              onClick={() => {
                void unsaved.closeTab(t.id)
              }}
            >
              <X className="size-3.5" />
            </button>
          </div>
        </TabContextMenu>
      ))}
    </nav>
  )
}

/** The drag data type of a tab being moved in the tab bar. */
const TAB_DRAG = 'application/x-papertidy-tab'

/** Shown while the tab's document has unsaved changes. */
function DirtyDot({ tabId, ready }: { tabId: string; ready: boolean }): React.JSX.Element | null {
  const dirty = useEditState(tabId).dirty
  if (!ready || !dirty) return null
  return (
    <span
      data-testid="tab-dirty"
      className="size-2 shrink-0 rounded-full bg-foreground/70"
      role="img"
      aria-label="Unsaved changes"
      title="Unsaved changes"
    />
  )
}
