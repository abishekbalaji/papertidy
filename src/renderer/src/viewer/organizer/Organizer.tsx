import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Copy,
  Crop,
  FileInput,
  FileOutput,
  FilePlus,
  LayoutGrid,
  RotateCcw,
  RotateCw,
  Scaling,
  Scissors,
  Tag,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import { displaySize } from '../core/layout'
import type { RenderJob } from '../core/scheduler'
import type { RenderService } from '../render-service'
import { PagesContextMenu } from '../context/menus'
import { ThumbCanvas } from '../Thumbnails'
import { useLabels } from '../labels-store'
import { navigation } from '../view-actions'
import { pageVersion, type TabView } from '../view-store'
import { deletePages, duplicatePages, insertDropped, insertFromFile, movePages, rotatePages } from './actions'
import { ORGANIZER_SIZES, organizer, useOrganizer } from '../core/organizer-store'

const PAD = 24
/** A stable empty selection (a new [] each time would re-render forever). */
const NONE: readonly number[] = []
/** Space around each thumbnail in its cell. */
const CELL_PAD = 10
const LABEL_H = 22
/** Thumbnails sit in a box this much taller than wide (a little more than A4). */
const BOX_RATIO = 1.42
const PRIORITY = 1
/** Pointer travel before a press becomes a drag. */
const DRAG_START = 5
/** Distance from the top/bottom edge where a drag scrolls the grid. */
const EDGE = 48

interface Grid {
  readonly cols: number
  readonly cellW: number
  readonly cellH: number
  readonly left: number
  readonly rows: number
}

function gridFor(width: number, size: number, count: number): Grid {
  const cellW = size + CELL_PAD * 2
  const cellH = Math.round(size * BOX_RATIO) + LABEL_H + CELL_PAD * 2
  const cols = Math.max(1, Math.floor((width - PAD * 2) / cellW))
  const left = Math.max(PAD, (width - cols * cellW) / 2)
  return { cols, cellW, cellH, left, rows: Math.ceil(count / cols) }
}

/** Where a drop at content point (x, y) would insert: before page index 0..count. */
function dropIndex(g: Grid, x: number, y: number, count: number): number {
  const row = Math.min(Math.max(0, Math.floor((y - PAD) / g.cellH)), Math.max(0, g.rows - 1))
  const col = Math.min(Math.max(0, Math.round((x - g.left) / g.cellW)), g.cols)
  return Math.min(count, row * g.cols + col)
}

interface Drag {
  readonly pointerId: number
  readonly startX: number
  readonly startY: number
  /** The press landed on a page that was already part of a larger selection. */
  readonly pressedPage: number
  readonly deferSelect: boolean
  active: boolean
  to: number
  clientY: number
}

/**
 * The page organizer (M5): every page as a thumbnail in a grid. Click,
 * Ctrl/Cmd+click and Shift+click select; drag to reorder; the toolbar and
 * keys rotate, delete, duplicate, move and insert pages. Each change is one
 * undo step.
 */
export function Organizer({
  docId,
  view,
  render,
  commands
}: {
  docId: string
  view: TabView
  render: RenderService
  commands: CommandBus
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [box, setBox] = useState({ width: 800, height: 600 })
  const [tick, setTick] = useState(0)
  const [drag, setDrag] = useState<{ to: number; count: number; x: number; y: number } | null>(null)
  /** Files dragged over the grid from outside: where they'd go. */
  const [fileDrop, setFileDrop] = useState<number | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const size = useOrganizer((s) => s.size)
  const selection = useOrganizer((s) => (s.docId === docId ? s.pages : NONE))
  const focus = useOrganizer((s) => (s.docId === docId ? s.focus : -1))
  const selected = useMemo(() => new Set(selection), [selection])
  const count = view.sizes.length
  const labels = useLabels((s) => {
    const l = s.byDoc[docId]
    return l?.custom ? l.labels : null
  })
  const rotation = view.layout.rotation
  const dpr = window.devicePixelRatio
  const g = gridFor(box.width, size, count)
  const totalHeight = PAD * 2 + g.rows * g.cellH

  // Visible rows, with one row of margin.
  const firstRow = Math.max(0, Math.floor((scrollTop - PAD) / g.cellH) - 1)
  const lastRow = Math.min(g.rows - 1, Math.ceil((scrollTop + box.height - PAD) / g.cellH) + 1)
  const visible: number[] = []
  for (let p = firstRow * g.cols; p < Math.min(count, (lastRow + 1) * g.cols); p++) visible.push(p)

  const thumbBox = (page: number): { x: number; y: number; w: number; h: number } => {
    const d = displaySize(view.sizes[page] ?? { width: 612, height: 792 }, rotation)
    const maxH = Math.round(size * BOX_RATIO)
    const k = Math.min(size / d.width, maxH / d.height)
    const w = Math.max(1, Math.round(d.width * k))
    const h = Math.max(1, Math.round(d.height * k))
    const row = Math.floor(page / g.cols)
    const col = page % g.cols
    const x = g.left + col * g.cellW + (g.cellW - w) / 2
    const y = PAD + row * g.cellH + CELL_PAD + (maxH - h)
    return { x, y, w, h }
  }
  const scaleFor = (page: number): number => {
    const d = displaySize(view.sizes[page] ?? { width: 612, height: 792 }, rotation)
    return (thumbBox(page).w * dpr) / d.width
  }

  useEffect(() => {
    const jobs: RenderJob[] = visible.map((page) => ({
      docId,
      version: pageVersion(view, page),
      page,
      scale: scaleFor(page),
      rotation,
      priority: PRIORITY
    }))
    render.scheduler.setWanted(docId, jobs, 'organizer')
    // The jobs depend only on what's listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [
    docId,
    render,
    firstRow,
    lastRow,
    g.cols,
    size,
    rotation,
    dpr,
    view.baseVersion,
    view.pageVersions,
    view.sizes
  ])
  useEffect(
    () => () => {
      render.scheduler.setWanted(docId, [], 'organizer')
    },
    [docId, render]
  )
  useEffect(
    () =>
      render.on((e) => {
        if ('key' in e && e.key.docId === docId) setTick((n) => n + 1)
      }),
    [docId, render]
  )
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setBox({ width: el.clientWidth, height: el.clientHeight })
    })
    ro.observe(el)
    el.focus()
    return () => {
      ro.disconnect()
    }
  }, [])

  // Keep the focused page in view (keyboard moves, after a page operation).
  useEffect(() => {
    const el = scrollRef.current
    if (!el || focus < 0 || focus >= count || dragRef.current?.active) return
    const row = Math.floor(focus / g.cols)
    const top = PAD + row * g.cellH
    if (top < el.scrollTop) el.scrollTo({ top: top - PAD })
    else if (top + g.cellH > el.scrollTop + el.clientHeight)
      el.scrollTo({ top: top + g.cellH - el.clientHeight + PAD })
  }, [focus, g.cols, g.cellH, count])

  // While dragging near the top or bottom edge, scroll.
  useEffect(() => {
    if (!drag) return
    let raf = 0
    const step = (): void => {
      const el = scrollRef.current
      const d = dragRef.current
      if (el && d?.active) {
        const r = el.getBoundingClientRect()
        const dy = d.clientY < r.top + EDGE ? -12 : d.clientY > r.bottom - EDGE ? 12 : 0
        if (dy !== 0) el.scrollTop += dy
      }
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
    }
  }, [drag !== null]) // eslint-disable-line react-hooks/exhaustive-deps -- runs for the drag's lifetime

  const contentPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = scrollRef.current
    const r = el?.getBoundingClientRect()
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) + (el?.scrollTop ?? 0) }
  }
  const pageAt = (x: number, y: number): number | null => {
    const row = Math.floor((y - PAD) / g.cellH)
    const col = Math.floor((x - g.left) / g.cellW)
    if (row < 0 || col < 0 || col >= g.cols) return null
    const p = row * g.cols + col
    return p < count ? p : null
  }
  const open = (page: number): void => {
    organizer.setOpen(docId, false)
    navigation.goTo(docId, page)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    const pt = contentPoint(e.clientX, e.clientY)
    const page = pageAt(pt.x, pt.y)
    scrollRef.current?.focus()
    if (page === null) {
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey) organizer.clear(docId)
      return
    }
    const toggle = e.ctrlKey || e.metaKey
    const range = e.shiftKey
    // Pressing a page of a multi-page selection keeps it (for dragging); a click without a drag selects just it.
    const deferSelect = selected.has(page) && !toggle && !range
    if (!deferSelect) organizer.click(docId, page, { toggle, range })
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      pressedPage: page,
      deferSelect,
      active: false,
      to: page,
      clientY: e.clientY
    }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const d = dragRef.current
    if (d?.pointerId !== e.pointerId) return
    d.clientY = e.clientY
    if (!d.active && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_START) return
    if (!d.active && organizer.selected(docId).length === 0) return
    d.active = true
    const pt = contentPoint(e.clientX, e.clientY)
    d.to = dropIndex(g, pt.x, pt.y, count)
    setDrag({ to: d.to, count: organizer.selected(docId).length, x: e.clientX, y: e.clientY })
  }
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    const d = dragRef.current
    if (d?.pointerId !== e.pointerId) return
    dragRef.current = null
    setDrag(null)
    if (d.active) {
      void movePages(commands, docId, d.to)
      return
    }
    if (d.deferSelect) organizer.click(docId, d.pressedPage, { toggle: false, range: false })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const mod = e.ctrlKey || e.metaKey
    const handled = (): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    const arrows: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -g.cols,
      ArrowDown: g.cols,
      Home: -count,
      End: count
    }
    const delta = arrows[e.key]
    if (delta !== undefined && !mod && !e.altKey) {
      organizer.moveFocus(docId, delta, count, e.shiftKey)
      handled()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
      void deletePages(commands, docId)
      handled()
    } else if (mod && e.key.toLowerCase() === 'a') {
      organizer.selectAll(docId, count)
      handled()
    } else if (mod && e.key.toLowerCase() === 'd') {
      void duplicatePages(commands, docId)
      handled()
    } else if (e.key === 'Enter' && focus >= 0) {
      open(focus)
      handled()
    } else if (e.key === 'Escape') {
      if (selection.length > 0) organizer.clear(docId)
      else organizer.setOpen(docId, false)
      handled()
    }
  }

  const marker = drag ? markerAt(drag.to) : fileDrop !== null ? markerAt(fileDrop) : null
  function markerAt(to: number): { x: number; y: number; h: number } {
    // Before page `to`; after the last page of a row it sits at that row's right edge.
    const atRowEnd = to > 0 && to % g.cols === 0
    const p = atRowEnd ? to - 1 : Math.min(to, count - 1)
    const row = Math.floor(p / g.cols)
    const col = (p % g.cols) + (atRowEnd || to === count ? 1 : 0)
    return { x: g.left + col * g.cellW - 2, y: PAD + row * g.cellH + CELL_PAD, h: g.cellH - CELL_PAD * 2 }
  }

  const none = selection.length === 0
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="organizer">
      <div
        role="toolbar"
        aria-label="Organize pages"
        className="flex h-10 shrink-0 items-center gap-1 border-b px-2 text-sm"
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            organizer.setOpen(docId, false)
          }}
          title="Back to the pages (Esc)"
        >
          <X /> Close
        </Button>
        <div className="mx-2 h-5 w-px bg-border" />
        <ToolButton
          label="Rotate left"
          disabled={none}
          onClick={() => void rotatePages(commands, docId, -90)}
        >
          <RotateCcw />
        </ToolButton>
        <ToolButton
          label="Rotate right"
          disabled={none}
          onClick={() => void rotatePages(commands, docId, 90)}
        >
          <RotateCw />
        </ToolButton>
        <ToolButton
          label="Delete pages (Delete)"
          disabled={none || selection.length >= count}
          onClick={() => void deletePages(commands, docId)}
        >
          <Trash2 />
        </ToolButton>
        <ToolButton
          label="Duplicate pages (Ctrl+D)"
          disabled={none}
          onClick={() => void duplicatePages(commands, docId)}
        >
          <Copy />
        </ToolButton>
        <ToolButton
          label="Move pages…"
          disabled={none}
          onClick={() => {
            organizer.openDialog('move', docId)
          }}
        >
          <ArrowLeftRight />
        </ToolButton>
        <ToolButton
          label="Insert blank pages…"
          disabled={false}
          onClick={() => {
            organizer.openDialog('insertBlank', docId)
          }}
        >
          <FilePlus />
        </ToolButton>
        <ToolButton
          label="Insert pages from a file…"
          disabled={false}
          onClick={() => void insertFromFile(render.host, docId)}
        >
          <FileInput />
        </ToolButton>
        <div className="mx-2 h-5 w-px bg-border" />
        <ToolButton
          label="Extract pages…"
          disabled={none}
          onClick={() => {
            organizer.openDialog('extract', docId)
          }}
        >
          <FileOutput />
        </ToolButton>
        <ToolButton
          label="Split document…"
          disabled={false}
          onClick={() => {
            organizer.openDialog('split', docId)
          }}
        >
          <Scissors />
        </ToolButton>
        <ToolButton
          label="Crop pages…"
          disabled={none}
          onClick={() => {
            organizer.openCropDialog(docId)
          }}
        >
          <Crop />
        </ToolButton>
        <ToolButton
          label="Resize pages…"
          disabled={none}
          onClick={() => {
            organizer.openDialog('resize', docId)
          }}
        >
          <Scaling />
        </ToolButton>
        <ToolButton
          label="Pages per sheet…"
          disabled={false}
          onClick={() => {
            organizer.openDialog('nup', docId)
          }}
        >
          <LayoutGrid />
        </ToolButton>
        <ToolButton
          label="Page labels…"
          disabled={false}
          onClick={() => {
            organizer.openDialog('labels', docId)
          }}
        >
          <Tag />
        </ToolButton>
        <span className="ml-2 text-xs text-muted-foreground" data-testid="organizer-status">
          {none ? `${count} pages` : `${selection.length} of ${count} selected`}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <ZoomOut className="size-4 text-muted-foreground" />
          <input
            type="range"
            aria-label="Thumbnail size"
            min={ORGANIZER_SIZES.min}
            max={ORGANIZER_SIZES.max}
            step={10}
            value={size}
            onChange={(e) => {
              organizer.setSize(Number(e.target.value))
            }}
          />
          <ZoomIn className="size-4 text-muted-foreground" />
        </div>
      </div>
      <div
        ref={scrollRef}
        tabIndex={0}
        data-testid="organizer-grid"
        aria-label="Pages"
        aria-multiselectable="true"
        role="listbox"
        className="relative min-h-0 flex-1 overflow-y-auto bg-muted outline-none"
        onScroll={(e) => {
          setScrollTop(e.currentTarget.scrollTop)
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          dragRef.current = null
          setDrag(null)
        }}
        onDoubleClick={(e) => {
          const pt = contentPoint(e.clientX, e.clientY)
          const page = pageAt(pt.x, pt.y)
          if (page !== null) open(page)
        }}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          // PDFs from outside go in where they're dropped (not opened as tabs).
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'copy'
          const pt = contentPoint(e.clientX, e.clientY)
          setFileDrop(dropIndex(g, pt.x, pt.y, count))
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setFileDrop(null)
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.stopPropagation()
          const pt = contentPoint(e.clientX, e.clientY)
          setFileDrop(null)
          void insertDropped(
            render.host,
            commands,
            docId,
            Array.from(e.dataTransfer.files),
            dropIndex(g, pt.x, pt.y, count)
          )
        }}
      >
        <PagesContextMenu docId={docId} commands={commands} testId="organizer-context-menu">
          <div style={{ height: totalHeight, position: 'relative' }}>
            {visible.map((page) => {
              const b = thumbBox(page)
              const isSel = selected.has(page)
              return (
                <div
                  key={page}
                  role="option"
                  aria-selected={isSel}
                  aria-label={`Page ${page + 1}`}
                  data-testid="organizer-page"
                  data-page={page}
                  className={cn(
                    'absolute flex flex-col items-center rounded-md',
                    isSel && 'bg-primary/15',
                    page === focus && 'outline-2 outline-offset-0 outline-primary/60 outline-dashed'
                  )}
                  style={{
                    left: g.left + (page % g.cols) * g.cellW + 2,
                    top: PAD + Math.floor(page / g.cols) * g.cellH + 2,
                    width: g.cellW - 4,
                    height: g.cellH - 4
                  }}
                >
                  <div style={{ marginTop: b.y - (PAD + Math.floor(page / g.cols) * g.cellH) - 2 }}>
                    <ThumbCanvas
                      version={pageVersion(view, page)}
                      render={render}
                      docId={docId}
                      page={page}
                      rotation={rotation}
                      scale={scaleFor(page)}
                      width={b.w}
                      height={b.h}
                      tick={tick}
                      current={isSel}
                    />
                  </div>
                  <span className="mt-1 text-xs tabular-nums text-muted-foreground">
                    {labels && labels[page] !== String(page + 1)
                      ? `${labels[page] ?? ''} (${page + 1})`
                      : page + 1}
                  </span>
                </div>
              )
            })}
            {marker && (
              <div
                data-testid="organizer-drop-marker"
                className="pointer-events-none absolute w-1 rounded bg-primary"
                style={{ left: marker.x, top: marker.y, height: marker.h }}
              />
            )}
          </div>
        </PagesContextMenu>
      </div>
      {drag && (
        <div
          className="pointer-events-none fixed z-50 rounded bg-primary px-2 py-0.5 text-xs text-primary-foreground shadow"
          style={{ left: drag.x + 12, top: drag.y + 12 }}
        >
          {drag.count === 1 ? '1 page' : `${drag.count} pages`}
        </div>
      )}
    </div>
  )
}

function ToolButton({
  label,
  disabled,
  onClick,
  children
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      disabled={disabled}
      // A click leaves the keyboard focus in the grid, so its keys keep working.
      onMouseDown={(e) => {
        e.preventDefault()
      }}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}
