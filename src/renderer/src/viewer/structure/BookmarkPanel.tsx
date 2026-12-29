import { useEffect, useMemo, useRef, useState } from 'react'
import { BookmarkPlus, ChevronRight, ListTree, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { OutlineNode } from '@shared/engine-types'
import { dropTarget, type OutlinePath } from '@shared/document/structure'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { useLabels } from '../labels-store'
import { useViews } from '../view-store'
import {
  addBookmarkHere,
  bookmarkUi,
  deleteBookmark,
  moveBookmark,
  nodeAt,
  renameBookmark,
  samePath,
  useBookmarkUi
} from './bookmark-actions'
import { headingsDialog } from './headings-store'

export type OutlineActivate = (node: OutlineNode) => void

const DRAG_TYPE = 'application/x-papertidy-bookmark'
const key = (p: OutlinePath): string => p.join('.')

type Where = 'before' | 'after' | 'inside'

/**
 * The document's bookmarks (M16): click to go there; add, rename (double
 * click or F2), delete, drag to reorder or nest, and Alt+Shift+arrows to
 * move with the keyboard. Every change is one undo step.
 */
export function BookmarkPanel({
  docId,
  render,
  commands,
  onActivate
}: {
  docId: string
  render: RenderService
  commands: CommandBus
  onActivate: OutlineActivate
}): React.JSX.Element {
  const [outline, setOutline] = useState<readonly OutlineNode[] | null>(null)
  const [expanded, setExpanded] = useState<Readonly<Record<string, boolean>>>({})
  const [menu, setMenu] = useState<{ x: number; y: number; path: OutlinePath } | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const structure = useViews((s) => s.views[docId]?.structure ?? 0)
  const labels = useLabels((s) => {
    const l = s.byDoc[docId]
    return l?.custom ? l.labels : null
  })
  const ui = useBookmarkUi()
  const selected = ui.docId === docId ? ui.selected : null
  const editing = ui.docId === docId ? ui.editing : null

  useEffect(() => {
    let live = true
    void render.host.outline(docId).then((r) => {
      if (live) setOutline(r.ok ? r.value : [])
    })
    return () => {
      live = false
    }
  }, [docId, render, structure])

  const isOpen = (path: OutlinePath, node: OutlineNode): boolean => expanded[key(path)] ?? node.open
  // Items in the order they show, for the arrow keys.
  const visible = useMemo(() => {
    const out: OutlinePath[] = []
    const walk = (nodes: readonly OutlineNode[], base: OutlinePath): void => {
      nodes.forEach((n, i) => {
        const p = [...base, i]
        out.push(p)
        if (n.children.length && (expanded[key(p)] ?? n.open)) walk(n.children, p)
      })
    }
    walk(outline ?? [], [])
    return out
  }, [outline, expanded])

  const select = (p: OutlinePath | null): void => {
    bookmarkUi.select(docId, p)
  }
  const siblings = (p: OutlinePath): number =>
    p.length <= 1 ? (outline?.length ?? 0) : (nodeAt(outline ?? [], p.slice(0, -1))?.children.length ?? 0)

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (editing || !outline) return
    const at = selected ? visible.findIndex((p) => samePath(p, selected)) : -1
    const node = selected ? nodeAt(outline, selected) : null
    if (e.altKey && e.shiftKey && selected) {
      const i = selected[selected.length - 1] ?? 0
      const parent = selected.slice(0, -1)
      if (e.key === 'ArrowUp' && i > 0) void moveBookmark(commands, docId, selected, parent, i - 1)
      else if (e.key === 'ArrowDown' && i < siblings(selected) - 1)
        void moveBookmark(commands, docId, selected, parent, i + 1)
      else if (e.key === 'ArrowRight' && i > 0) {
        const into = [...parent, i - 1]
        setExpanded((x) => ({ ...x, [key(into)]: true }))
        void moveBookmark(commands, docId, selected, into, nodeAt(outline, into)?.children.length ?? 0)
      } else if (e.key === 'ArrowLeft' && parent.length > 0)
        void moveBookmark(
          commands,
          docId,
          selected,
          parent.slice(0, -1),
          (parent[parent.length - 1] ?? 0) + 1
        )
      else return
      e.preventDefault()
      return
    }
    if (e.key === 'ArrowDown') select(visible[Math.min(visible.length - 1, at + 1)] ?? null)
    else if (e.key === 'ArrowUp') select(visible[Math.max(0, at - 1)] ?? null)
    else if (e.key === 'ArrowRight' && selected && node?.children.length)
      setExpanded((x) => ({ ...x, [key(selected)]: true }))
    else if (e.key === 'ArrowLeft' && selected && node?.children.length && isOpen(selected, node))
      setExpanded((x) => ({ ...x, [key(selected)]: false }))
    else if (e.key === 'Enter' && node) onActivate(node)
    else if (e.key === 'F2' && selected) bookmarkUi.edit(docId, selected)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selected)
      void deleteBookmark(commands, docId, selected)
    else return
    e.preventDefault()
    // Keep the panel's own keys away from the document (arrows nudge, Delete deletes annotations).
    e.stopPropagation()
  }

  return (
    <div className="flex h-full flex-col" data-testid="bookmark-panel">
      <div className="flex shrink-0 items-center gap-1 border-b px-1 py-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Add Bookmark"
          title="Add Bookmark (Ctrl+B): the selected text, or the top of the view"
          data-testid="bookmark-add"
          onClick={() => void addBookmarkHere(render, commands, docId)}
        >
          <BookmarkPlus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Delete Bookmark"
          data-testid="bookmark-delete"
          disabled={!selected}
          onClick={() => {
            if (selected) void deleteBookmark(commands, docId, selected)
          }}
        >
          <Trash2 />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Bookmarks from Headings"
          title="Bookmarks from Headings…"
          data-testid="bookmark-headings"
          onClick={() => {
            headingsDialog.open(docId)
          }}
        >
          <ListTree />
        </Button>
      </div>
      {outline === null ? (
        <p className="p-3 text-sm text-muted-foreground">Loading…</p>
      ) : outline.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">
          This document has no bookmarks. Select text or scroll to a place, then Add Bookmark.
        </p>
      ) : (
        <ul
          ref={listRef}
          role="tree"
          aria-label="Bookmarks"
          data-testid="outline"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto p-1 text-sm outline-none"
          onKeyDown={onKeyDown}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault()
          }}
          onDrop={(e) => {
            // Below the last item: to the end of the top level.
            const raw = e.dataTransfer.getData(DRAG_TYPE)
            if (!raw || e.defaultPrevented) return
            e.preventDefault()
            const from = JSON.parse(raw) as OutlinePath
            const t = dropTarget(from, [outline.length - 1], 'after', 0)
            if (t) void moveBookmark(commands, docId, from, t.parent, t.index)
          }}
        >
          {outline.map((n, i) => (
            <Item
              key={i}
              node={n}
              path={[i]}
              ctx={{
                docId,
                commands,
                labelOf: (page) => labels?.[page] ?? String(page + 1),
                selected,
                editing,
                isOpen,
                toggle: (p, open) => {
                  setExpanded((x) => ({ ...x, [key(p)]: open }))
                },
                activate: (p, node) => {
                  select(p)
                  listRef.current?.focus()
                  if (node.target) onActivate(node)
                },
                menu: (x, y, p) => {
                  select(p)
                  setMenu({ x, y, path: p })
                }
              }}
            />
          ))}
        </ul>
      )}
      {menu && (
        <BookmarkMenu
          {...menu}
          onClose={() => {
            setMenu(null)
          }}
          onRename={() => {
            bookmarkUi.edit(docId, menu.path)
          }}
          onDelete={() => void deleteBookmark(commands, docId, menu.path)}
          onAdd={() => void addBookmarkHere(render, commands, docId)}
        />
      )}
    </div>
  )
}

interface Ctx {
  readonly docId: string
  readonly commands: CommandBus
  /** The page's label (M5), for the tooltip. */
  readonly labelOf: (page: number) => string
  readonly selected: OutlinePath | null
  readonly editing: OutlinePath | null
  readonly isOpen: (p: OutlinePath, n: OutlineNode) => boolean
  readonly toggle: (p: OutlinePath, open: boolean) => void
  readonly activate: (p: OutlinePath, n: OutlineNode) => void
  readonly menu: (x: number, y: number, p: OutlinePath) => void
}

function Item({ node, path, ctx }: { node: OutlineNode; path: OutlinePath; ctx: Ctx }): React.JSX.Element {
  const [drop, setDrop] = useState<Where | null>(null)
  const hasChildren = node.children.length > 0
  const open = hasChildren && ctx.isOpen(path, node)
  const isSelected = samePath(path, ctx.selected)
  const isEditing = samePath(path, ctx.editing)
  const where = (e: React.DragEvent): Where => {
    const r = e.currentTarget.getBoundingClientRect()
    const f = (e.clientY - r.top) / r.height
    return f < 0.25 ? 'before' : f > 0.75 ? 'after' : 'inside'
  }
  return (
    <li
      role="treeitem"
      aria-expanded={hasChildren ? open : undefined}
      aria-selected={isSelected}
      aria-level={path.length}
    >
      <div
        data-testid="bookmark-row"
        data-path={path.join('.')}
        data-drop={drop ?? undefined}
        draggable={!isEditing}
        className={cn(
          'flex items-center rounded border-y-2 border-transparent',
          isSelected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
          drop === 'before' && 'border-t-ring',
          drop === 'after' && 'border-b-ring',
          drop === 'inside' && 'ring-2 ring-ring'
        )}
        style={{ paddingLeft: (path.length - 1) * 14 }}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(path))
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
          e.preventDefault()
          e.stopPropagation()
          setDrop(where(e))
        }}
        onDragLeave={() => {
          setDrop(null)
        }}
        onDrop={(e) => {
          setDrop(null)
          const raw = e.dataTransfer.getData(DRAG_TYPE)
          if (!raw) return
          e.preventDefault()
          e.stopPropagation()
          const from = JSON.parse(raw) as OutlinePath
          const w = where(e)
          const t = dropTarget(from, path, w, node.children.length)
          if (!t) return
          if (w === 'inside') ctx.toggle(path, true)
          void moveBookmark(ctx.commands, ctx.docId, from, t.parent, t.index)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          ctx.menu(e.clientX, e.clientY, path)
        }}
      >
        {hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={open ? `Collapse ${node.title}` : `Expand ${node.title}`}
            className="grid size-6 shrink-0 place-items-center"
            onClick={() => {
              ctx.toggle(path, !open)
            }}
          >
            <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          </button>
        ) : (
          <span className="size-6 shrink-0" />
        )}
        {isEditing ? (
          <RenameBox
            title={node.title}
            onDone={(title) => {
              if (title === null) bookmarkUi.select(ctx.docId, path)
              else void renameBookmark(ctx.commands, ctx.docId, path, title, node.title)
            }}
          />
        ) : (
          <button
            type="button"
            tabIndex={-1}
            data-testid="outline-item"
            className={cn(
              'min-w-0 flex-1 truncate py-1 pr-2 text-left',
              node.target === null && 'text-muted-foreground'
            )}
            title={
              node.target?.kind === 'page'
                ? `${node.title} (page ${ctx.labelOf(node.target.page)})`
                : node.title
            }
            onClick={() => {
              ctx.activate(path, node)
            }}
            onDoubleClick={() => {
              bookmarkUi.edit(ctx.docId, path)
            }}
          >
            {node.title || '(untitled)'}
          </button>
        )}
      </div>
      {open && (
        <ul role="group">
          {node.children.map((c, i) => (
            <Item key={i} node={c} path={[...path, i]} ctx={ctx} />
          ))}
        </ul>
      )}
    </li>
  )
}

/** Rename in place: Enter or leaving the box keeps it, Esc doesn't. */
function RenameBox({
  title,
  onDone
}: {
  title: string
  onDone: (title: string | null) => void
}): React.JSX.Element {
  const [value, setValue] = useState(title)
  const done = useRef(false)
  const finish = (v: string | null): void => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  return (
    <input
      autoFocus
      data-testid="bookmark-rename"
      aria-label="Bookmark title"
      className="min-w-0 flex-1 rounded border bg-background px-1 py-0.5"
      value={value}
      onFocus={(e) => {
        e.currentTarget.select()
      }}
      onChange={(e) => {
        setValue(e.target.value)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(value)
        else if (e.key === 'Escape') finish(null)
      }}
      onBlur={() => {
        finish(value)
      }}
    />
  )
}

function BookmarkMenu(props: {
  x: number
  y: number
  onClose: () => void
  onRename: () => void
  onDelete: () => void
  onAdd: () => void
}): React.JSX.Element {
  const { x, y, onClose } = props
  useEffect(() => {
    const close = (): void => {
      onClose()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [onClose])
  const item = (label: string, testId: string, run: () => void): React.JSX.Element => (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      className="block w-full rounded px-3 py-1 text-left hover:bg-accent"
      onPointerDown={(e) => {
        e.stopPropagation()
      }}
      onClick={() => {
        onClose()
        run()
      }}
    >
      {label}
    </button>
  )
  return (
    <div
      role="menu"
      data-testid="bookmark-menu"
      className="fixed z-50 min-w-40 rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
      style={{ left: x, top: y }}
    >
      {item('Rename', 'bookmark-menu-rename', props.onRename)}
      {item('Add Bookmark After', 'bookmark-menu-add', props.onAdd)}
      {item('Delete', 'bookmark-menu-delete', props.onDelete)}
    </div>
  )
}
