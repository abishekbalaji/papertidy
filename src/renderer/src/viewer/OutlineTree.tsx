import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { OutlineNode } from '@shared/engine-types'
import { cn } from '@/lib/utils'
import type { RenderService } from './render-service'
import { useViews } from './view-store'

export type OutlineActivate = (node: OutlineNode) => void

/** Loads and shows the document outline (bookmarks) as an expandable tree. */
export function OutlineTree({
  docId,
  render,
  onActivate
}: {
  docId: string
  render: RenderService
  onActivate: OutlineActivate
}): React.JSX.Element {
  const [outline, setOutline] = useState<readonly OutlineNode[] | null>(null)
  // Page operations change the outline (M5).
  const structure = useViews((s) => s.views[docId]?.structure ?? 0)
  useEffect(() => {
    let live = true
    void render.host.outline(docId).then((r) => {
      if (live) setOutline(r.ok ? r.value : [])
    })
    return () => {
      live = false
    }
  }, [docId, render, structure])

  if (outline === null) return <p className="p-3 text-sm text-muted-foreground">Loading…</p>
  if (outline.length === 0)
    return <p className="p-3 text-sm text-muted-foreground">This document has no bookmarks.</p>
  return (
    <ul
      role="tree"
      aria-label="Bookmarks"
      data-testid="outline"
      className="h-full overflow-y-auto p-1 text-sm"
    >
      {outline.map((n, i) => (
        <OutlineItem key={i} node={n} depth={0} onActivate={onActivate} />
      ))}
    </ul>
  )
}

function OutlineItem({
  node,
  depth,
  onActivate
}: {
  node: OutlineNode
  depth: number
  onActivate: OutlineActivate
}): React.JSX.Element {
  const [open, setOpen] = useState(node.open)
  const hasChildren = node.children.length > 0
  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={false}>
      <div className="flex items-center rounded hover:bg-accent" style={{ paddingLeft: depth * 14 }}>
        {hasChildren ? (
          <button
            type="button"
            aria-label={open ? `Collapse ${node.title}` : `Expand ${node.title}`}
            className="grid size-6 shrink-0 place-items-center"
            onClick={() => {
              setOpen(!open)
            }}
          >
            <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          </button>
        ) : (
          <span className="size-6 shrink-0" />
        )}
        <button
          type="button"
          data-testid="outline-item"
          className="min-w-0 flex-1 truncate py-1 pr-2 text-left"
          title={node.title}
          disabled={node.target === null}
          onClick={() => {
            onActivate(node)
          }}
        >
          {node.title || '(untitled)'}
        </button>
      </div>
      {hasChildren && open && (
        <ul role="group">
          {node.children.map((c, i) => (
            <OutlineItem key={i} node={c} depth={depth + 1} onActivate={onActivate} />
          ))}
        </ul>
      )}
    </li>
  )
}
