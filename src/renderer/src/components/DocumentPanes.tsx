import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ErrorBoundary } from './ErrorBoundary'
import { PasswordDialog } from './PasswordDialog'
import type { RenderService } from '../viewer/render-service'
import { ViewerPane } from '../viewer/ViewerPane'
import { flattenSignatures } from '../viewer/sign/flatten'
import type { CommandBus } from '../state/commands'
import { split, useSplit } from '../state/split'
import type { UnsavedGuard } from '../state/unsaved'
import { type DocumentController, type Tab } from '../state/documents'
import { ErrorPanel } from './ErrorPanel'

/** A document's pane, with its own error boundary so one tab's crash doesn't take the window. */
export function GuardedPane({
  tab,
  inactive = false,
  render,
  docs,
  unsaved,
  commands
}: {
  tab: Tab
  inactive?: boolean
  render: RenderService
  docs: DocumentController
  unsaved: UnsavedGuard
  commands: CommandBus
}): React.JSX.Element {
  return (
    <ErrorBoundary
      key={tab.id}
      fallback={(error, reset) => (
        <ErrorPanel
          title="This tab hit a problem"
          message={error.message}
          actions={
            <>
              <Button variant="outline" onClick={reset}>
                Try again
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  void unsaved.closeTab(tab.id)
                }}
              >
                Close tab
              </Button>
            </>
          }
        />
      )}
    >
      <DocumentPane
        tab={tab}
        inactive={inactive}
        render={render}
        docs={docs}
        unsaved={unsaved}
        commands={commands}
      />
    </ErrorBoundary>
  )
}

/** Split view (M19): two documents side by side, a divider between; a click makes a pane active. */
export function SplitPanes({
  panes,
  activeId,
  pane,
  tabs,
  docs
}: {
  panes: readonly [string, string]
  activeId: string
  pane: (tab: Tab, inactive: boolean) => React.ReactNode
  tabs: readonly Tab[]
  docs: DocumentController
}): React.JSX.Element {
  const ratio = useSplit((s) => s.ratio)
  const box = useRef<HTMLDivElement>(null)
  const side = (id: string, i: number): React.JSX.Element | null => {
    const tab = tabs.find((t) => t.id === id)
    if (!tab) return null
    const on = id === activeId
    return (
      <div
        data-testid="split-pane"
        data-doc-id={id}
        data-active={on}
        aria-label={`${tab.handle.name}${on ? ' (active)' : ''}`}
        role="region"
        className={cn('min-w-0 border-t-2', on ? 'border-primary' : 'border-transparent')}
        style={i === 0 ? { width: `${ratio * 100}%` } : { flex: 1 }}
        onPointerDownCapture={() => {
          if (!on) docs.activate(id)
        }}
      >
        {pane(tab, !on)}
      </div>
    )
  }
  const drag = (e: React.PointerEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent): void => {
      const r = box.current?.getBoundingClientRect()
      if (r && r.width > 0) split.setRatio((ev.clientX - r.left) / r.width)
    }
    const up = (): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  return (
    <div ref={box} className="flex h-full" data-testid="split-view">
      {side(panes[0], 0)}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the two documents"
        aria-valuemin={20}
        aria-valuemax={80}
        aria-valuenow={Math.round(ratio * 100)}
        tabIndex={0}
        data-testid="split-divider"
        className="w-1.5 shrink-0 cursor-col-resize bg-border hover:bg-ring focus-visible:bg-ring focus-visible:outline-none"
        onPointerDown={drag}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02
          if (e.key === 'ArrowLeft') split.setRatio(ratio - step)
          else if (e.key === 'ArrowRight') split.setRatio(ratio + step)
          else if (e.key === 'Home') split.setRatio(0)
          else if (e.key === 'End') split.setRatio(1)
          else return
          e.preventDefault()
        }}
      />
      {side(panes[1], 1)}
    </div>
  )
}

function DocumentPane({
  tab,
  inactive,
  render,
  docs,
  unsaved,
  commands
}: {
  tab: Tab
  inactive: boolean
  render: RenderService
  docs: DocumentController
  unsaved: UnsavedGuard
  commands: CommandBus
}): React.JSX.Element {
  const { status } = tab
  switch (status.kind) {
    case 'loading':
      return <p className="p-8 text-sm text-muted-foreground">Opening {tab.handle.name}…</p>
    case 'password':
      return (
        <>
          <p className="p-8 text-sm text-muted-foreground">“{tab.handle.name}” is password protected.</p>
          <PasswordDialog
            key={tab.id}
            fileName={tab.handle.name}
            error={status.error}
            submitting={status.submitting}
            onSubmit={(pw) => void docs.submitPassword(tab.id, pw)}
            onCancel={() => {
              void unsaved.closeTab(tab.id)
            }}
          />
        </>
      )
    case 'error':
      return (
        <ErrorPanel
          title={`Couldn't open “${tab.handle.name}”`}
          message={status.error.message}
          actions={
            <>
              {status.canReopen && <Button onClick={() => void docs.reopen(tab.id)}>Reopen</Button>}
              <Button
                variant="outline"
                onClick={() => {
                  void unsaved.closeTab(tab.id)
                }}
              >
                Close tab
              </Button>
            </>
          }
        />
      )
    case 'ready':
      return (
        <ViewerPane
          docId={tab.id}
          inactive={inactive}
          render={render}
          commands={commands}
          onFlattenSignatures={() => void flattenSignatures(render.host, docs, commands, tab.id)}
          docs={docs}
        />
      )
  }
}
