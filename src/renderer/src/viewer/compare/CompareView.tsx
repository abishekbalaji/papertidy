import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, FileDown, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  CELL_PT,
  regions,
  summarize,
  thresholdFor,
  type CompareResult,
  type PageRow,
  type PageSizePt,
  type VisualDiff
} from '@shared/compare/compare'
import type { RenderJob } from '../core/scheduler'
import type { RenderService } from '../render-service'
import { ThumbCanvas } from '../Thumbnails'
import { changeList, type ChangeItem } from '@shared/compare/compare-changes'
import { compare, useCompare, type CompareSession } from './compare-store'
import type { DocumentController } from '../../state/documents'
import { closeCompare, exportComparison } from './run-compare'

const GAP = 16
const LABEL = 22
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4]

interface RowBox {
  readonly row: PageRow
  readonly top: number
  readonly height: number
  /** CSS px per point (the same for both sides, so sizes compare honestly). */
  readonly scale: number
  readonly old: PageSizePt | null
  readonly new: PageSizePt | null
}

function layoutRows(r: CompareResult, colWidth: number): RowBox[] {
  const out: RowBox[] = []
  let top = GAP
  for (const row of r.rows) {
    const a = 'a' in row ? (r.old.sizes[row.a] ?? null) : null
    const b = 'b' in row ? (r.new.sizes[row.b] ?? null) : null
    const scale = colWidth / Math.max(a?.width ?? 0, b?.width ?? 0, 1)
    const height = LABEL + Math.max(a?.height ?? 0, b?.height ?? 0) * scale
    out.push({ row, top, height, scale, old: a, new: b })
    top += height + GAP
  }
  return out
}

/** A highlight on one side of a row. */
interface Mark {
  readonly rect: readonly [number, number, number, number]
  readonly kind: 'insert' | 'delete' | 'replace'
  readonly change: number
  /** A caret: where the change goes on the side it has no words on. */
  readonly caret: boolean
}

function quadRect(q: readonly number[]): [number, number, number, number] {
  const xs = [q[0] ?? 0, q[2] ?? 0, q[4] ?? 0, q[6] ?? 0]
  const ys = [q[1] ?? 0, q[3] ?? 0, q[5] ?? 0, q[7] ?? 0]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** Text highlights by side and page. */
function textMarks(r: CompareResult): { old: Map<number, Mark[]>; new: Map<number, Mark[]> } {
  const old = new Map<number, Mark[]>()
  const neu = new Map<number, Mark[]>()
  const add = (m: Map<number, Mark[]>, page: number, mark: Mark): void => {
    const list = m.get(page)
    if (list) list.push(mark)
    else m.set(page, [mark])
  }
  r.text.forEach((c, change) => {
    for (const w of c.old)
      for (const q of w.quads) add(old, w.page, { rect: quadRect(q), kind: c.kind, change, caret: false })
    for (const w of c.new)
      for (const q of w.quads) add(neu, w.page, { rect: quadRect(q), kind: c.kind, change, caret: false })
    if (c.oldAt) {
      const { page, x, y, height } = c.oldAt
      add(old, page, { rect: [x - 1, y, x + 1, y + height], kind: c.kind, change, caret: true })
    }
    if (c.newAt) {
      const { page, x, y, height } = c.newAt
      add(neu, page, { rect: [x - 1, y, x + 1, y + height], kind: c.kind, change, caret: true })
    }
  })
  return { old, new: neu }
}

const MARK_CLASS = {
  insert: 'bg-green-500/35',
  delete: 'bg-red-500/35',
  replace: 'bg-amber-400/45'
} as const
const CARET_CLASS = { insert: 'bg-green-600', delete: 'bg-red-600', replace: 'bg-amber-500' } as const

/** The side-by-side comparison (M15): a full-window view over the tabs. */
export function CompareView({
  render,
  docs
}: {
  render: RenderService
  docs: DocumentController
}): React.JSX.Element | null {
  const session = useCompare((s) => s.session)
  if (!session) return null
  return <CompareBody render={render} docs={docs} session={session} />
}

function CompareBody({
  render,
  docs,
  session
}: {
  render: RenderService
  docs: DocumentController
  session: CompareSession
}): React.JSX.Element {
  const mode = useCompare((s) => s.mode)
  const sensitivity = useCompare((s) => s.sensitivity)
  const current = useCompare((s) => s.current)
  const r = session.result
  const threshold = thresholdFor(sensitivity)
  const items = useMemo(() => changeList(r, mode, threshold), [r, mode, threshold])
  const summary = useMemo(() => summarize(r, threshold), [r, threshold])
  const marks = useMemo(() => textMarks(r), [r])
  const visualByRow = useMemo(() => new Map(r.visual.map((v) => [v.row, v])), [r])

  const scrollRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 600 })
  const [scrollTop, setScrollTop] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [tick, setTick] = useState(0)
  const dpr = window.devicePixelRatio

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.focus()
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight })
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
    }
  }, [])

  const colWidth = Math.max(120, (size.w - 3 * GAP) / 2) * zoom
  const boxes = useMemo(() => layoutRows(r, colWidth), [r, colWidth])
  const total = (boxes.at(-1)?.top ?? 0) + (boxes.at(-1)?.height ?? 0) + GAP
  const visible = boxes
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.top + b.height >= scrollTop - size.h / 2 && b.top <= scrollTop + size.h * 1.5)

  // Ask for the visible pages of both hidden documents.
  useEffect(() => {
    const want = (side: 'old' | 'new'): RenderJob[] =>
      visible.flatMap(({ b }) => {
        const page = side === 'old' ? ('a' in b.row ? b.row.a : -1) : 'b' in b.row ? b.row.b : -1
        if (page < 0) return []
        return [
          { docId: session[side].docId, version: 1, page, scale: b.scale * dpr, rotation: 0, priority: 0 }
        ]
      })
    render.scheduler.setWanted(session.old.docId, want('old'), 'compare')
    render.scheduler.setWanted(session.new.docId, want('new'), 'compare')
    // `visible` is derived from the deps listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [render, session, boxes, scrollTop, size.h, dpr])
  useEffect(
    () =>
      render.on((e) => {
        if ('key' in e && (e.key.docId === session.old.docId || e.key.docId === session.new.docId))
          setTick((n) => n + 1)
      }),
    [render, session]
  )

  const close = (): void => {
    closeCompare(render.host, render)
  }
  const goTo = (index: number): void => {
    const it: ChangeItem | undefined = items[index]
    const b = it ? boxes[it.row] : undefined
    const el = scrollRef.current
    if (!it || !b || !el) return
    compare.setCurrent(index)
    el.scrollTo({ top: Math.max(0, b.top + LABEL + it.y * b.scale - el.clientHeight / 3) })
  }
  const step = (d: 1 | -1): void => {
    if (items.length === 0) return
    goTo(current < 0 ? (d === 1 ? 0 : items.length - 1) : (current + d + items.length) % items.length)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target
      if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement) return
      if (e.key === 'Escape') close()
      else if (e.key === 'n' || e.key === 'F8') step(e.shiftKey ? -1 : 1)
      else if (e.key === 'p') step(-1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  })

  const currentItem = items[current]
  const currentChange = currentItem?.text ?? -1
  const none =
    r.text.length === 0 && r.rows.every((x) => x.kind === 'pair') && r.visual.every((v) => v.max === 0)

  return (
    <div data-testid="compare-view" className="fixed inset-0 z-40 flex flex-col bg-background">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3 text-sm">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close comparison"
          data-testid="compare-close"
          onClick={close}
        >
          <X />
        </Button>
        <span className="min-w-0 truncate font-medium" title={`${session.old.name} → ${session.new.name}`}>
          <span data-testid="compare-old-name">{session.old.name}</span>
          <span className="px-2 text-muted-foreground">→</span>
          <span data-testid="compare-new-name">{session.new.name}</span>
        </span>
        <div className="ml-auto flex items-center gap-1" role="group" aria-label="Compare">
          {(['text', 'visual'] as const).map((m) => (
            <Button
              key={m}
              size="sm"
              variant={mode === m ? 'secondary' : 'ghost'}
              aria-pressed={mode === m}
              data-testid={`compare-mode-${m}`}
              onClick={() => {
                compare.setMode(m)
              }}
            >
              {m === 'text' ? 'Text' : 'Visual'}
            </Button>
          ))}
        </div>
        {mode === 'visual' && (
          <label className="flex items-center gap-2">
            Sensitivity
            <input
              type="range"
              min={0}
              max={100}
              value={sensitivity}
              data-testid="compare-sensitivity"
              aria-label="Sensitivity"
              onChange={(e) => {
                compare.setSensitivity(Number(e.target.value))
              }}
            />
          </label>
        )}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous change"
            data-testid="compare-prev"
            onClick={() => {
              step(-1)
            }}
          >
            <ChevronUp />
          </Button>
          <span className="w-20 text-center tabular-nums" data-testid="compare-position">
            {items.length === 0 ? 'No changes' : `${current < 0 ? '–' : current + 1} of ${items.length}`}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next change"
            data-testid="compare-next"
            onClick={() => {
              step(1)
            }}
          >
            <ChevronDown />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Zoom out"
            disabled={zoom <= (ZOOMS[0] ?? 0.5)}
            onClick={() => {
              setZoom((z) => [...ZOOMS].reverse().find((x) => x < z) ?? z)
            }}
          >
            <ZoomOut />
          </Button>
          <span className="w-12 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Zoom in"
            disabled={zoom >= (ZOOMS.at(-1) ?? 4)}
            onClick={() => {
              setZoom((z) => ZOOMS.find((x) => x > z) ?? z)
            }}
          >
            <ZoomIn />
          </Button>
        </div>
        <Button
          variant="outline"
          size="sm"
          data-testid="compare-export"
          title="The new version with the changes marked as annotations, after a summary"
          onClick={() => void exportComparison(render.host, render, docs)}
        >
          <FileDown /> Export Annotated PDF
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r" aria-label="Changes">
          <section className="space-y-1 border-b p-3 text-sm" data-testid="compare-summary">
            {none ? (
              <p data-testid="compare-none">No differences found.</p>
            ) : mode === 'text' ? (
              <>
                <p data-testid="compare-summary-text">
                  {summary.replaced} replaced · {summary.inserted} inserted · {summary.deleted} deleted
                </p>
                <p className="text-muted-foreground">
                  {summary.wordsInserted} words in, {summary.wordsDeleted} words out
                </p>
              </>
            ) : (
              <p data-testid="compare-summary-visual">
                {summary.pagesVisual} {summary.pagesVisual === 1 ? 'page looks' : 'pages look'} different
              </p>
            )}
            {(summary.pagesInserted > 0 || summary.pagesDeleted > 0 || summary.pagesMoved > 0) && (
              <p data-testid="compare-summary-pages">
                Pages: {summary.pagesInserted} inserted · {summary.pagesDeleted} deleted ·{' '}
                {summary.pagesMoved} moved
              </p>
            )}
            {summary.pagesResized > 0 && (
              <p>
                {summary.pagesResized} {summary.pagesResized === 1 ? 'page changed' : 'pages changed'} size
              </p>
            )}
            {r.textless.old + r.textless.new > 0 && (
              <p className="text-muted-foreground">Pages without text are compared visually only.</p>
            )}
          </section>
          <ol className="min-h-0 flex-1 overflow-y-auto p-1 text-sm" data-testid="compare-changes">
            {items.map((it, i) => (
              <li key={`${it.row}-${it.kind}-${i}`}>
                <button
                  type="button"
                  data-testid="compare-change"
                  data-kind={it.kind}
                  aria-current={i === current ? 'true' : undefined}
                  className={cn(
                    'w-full rounded px-2 py-1 text-left hover:bg-muted',
                    i === current && 'bg-accent text-accent-foreground'
                  )}
                  onClick={() => {
                    goTo(i)
                  }}
                >
                  {it.label}
                </button>
              </li>
            ))}
          </ol>
        </aside>
        <div
          ref={scrollRef}
          tabIndex={0}
          data-testid="compare-scroller"
          className="min-w-0 flex-1 overflow-auto bg-muted outline-none"
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop)
          }}
        >
          <div className="relative" style={{ height: total, width: 2 * colWidth + 3 * GAP }}>
            {visible.map(({ b, i }) => (
              <RowView
                key={i}
                index={i}
                box={b}
                colWidth={colWidth}
                render={render}
                session={session}
                tick={tick}
                mode={mode}
                threshold={threshold}
                oldMarks={'a' in b.row ? marks.old.get(b.row.a) : undefined}
                newMarks={'b' in b.row ? marks.new.get(b.row.b) : undefined}
                visual={visualByRow.get(i)}
                currentChange={currentChange}
                currentRow={currentItem?.row === i}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function RowView(props: {
  index: number
  box: RowBox
  colWidth: number
  render: RenderService
  session: CompareSession
  tick: number
  mode: 'text' | 'visual'
  threshold: number
  oldMarks: readonly Mark[] | undefined
  newMarks: readonly Mark[] | undefined
  visual: VisualDiff | undefined
  currentChange: number
  currentRow: boolean
}): React.JSX.Element {
  const { index, box, colWidth, render, session, tick, mode, threshold, visual, currentChange } = props
  const { row } = box
  const label = (side: 'old' | 'new'): string => {
    if (side === 'old') return 'a' in row ? `Old page ${row.a + 1}` : ''
    if (row.kind === 'moved') return `New page ${row.b + 1} (moved from ${row.a + 1})`
    return 'b' in row ? `New page ${row.b + 1}` : ''
  }
  const cell = (side: 'old' | 'new'): React.JSX.Element => {
    const page = side === 'old' ? ('a' in row ? row.a : -1) : 'b' in row ? row.b : -1
    const size = side === 'old' ? box.old : box.new
    const left = side === 'old' ? GAP : 2 * GAP + colWidth
    if (page < 0 || !size) {
      const other = box.old ?? box.new
      return (
        <div
          data-testid="compare-placeholder"
          className="absolute grid place-items-center rounded-sm border-2 border-dashed border-border text-sm text-muted-foreground"
          style={{
            left,
            top: LABEL,
            width: (other?.width ?? 612) * box.scale,
            height: (other?.height ?? 792) * box.scale
          }}
        >
          {side === 'old' ? 'Not in the old version' : 'Deleted from the new version'}
        </div>
      )
    }
    const w = size.width * box.scale
    const h = size.height * box.scale
    const marks = side === 'old' ? props.oldMarks : props.newMarks
    return (
      <>
        <span className="absolute text-xs text-muted-foreground" style={{ left, top: 2 }}>
          {label(side)}
        </span>
        <div
          className="absolute"
          style={{ left, top: LABEL, width: w, height: h }}
          data-testid={`compare-page-${side}`}
          data-page={page}
        >
          <ThumbCanvas
            render={render}
            docId={session[side].docId}
            version={1}
            page={page}
            rotation={0}
            scale={box.scale * window.devicePixelRatio}
            width={w}
            height={h}
            tick={tick}
            current={false}
          />
          {mode === 'text' &&
            marks?.map((m, k) => (
              <div
                key={k}
                data-testid="compare-mark"
                data-kind={m.kind}
                data-caret={m.caret || undefined}
                data-current={m.change === currentChange || undefined}
                className={cn(
                  'pointer-events-none absolute',
                  m.caret ? CARET_CLASS[m.kind] : MARK_CLASS[m.kind],
                  m.change === currentChange && 'outline outline-2 outline-offset-1 outline-ring'
                )}
                style={{
                  left: m.rect[0] * box.scale,
                  top: m.rect[1] * box.scale,
                  width: Math.max(2, (m.rect[2] - m.rect[0]) * box.scale),
                  height: (m.rect[3] - m.rect[1]) * box.scale
                }}
              />
            ))}
          {mode === 'visual' && visual && (
            <VisualOverlay diff={visual} threshold={threshold} scale={box.scale} width={w} height={h} />
          )}
        </div>
      </>
    )
  }
  return (
    <div
      data-testid="compare-row"
      data-row={index}
      data-kind={row.kind}
      className={cn('absolute left-0', props.currentRow && 'bg-accent/40')}
      style={{ top: box.top, height: box.height, width: 2 * colWidth + 3 * GAP }}
    >
      {cell('old')}
      {cell('new')}
    </div>
  )
}

/** Changed cells tinted, and boxes round the regions. */
function VisualOverlay({
  diff,
  threshold,
  scale,
  width,
  height
}: {
  diff: VisualDiff
  threshold: number
  scale: number
  width: number
  height: number
}): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const boxes = useMemo(() => regions(diff, threshold), [diff, threshold])
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = window.devicePixelRatio
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.scale(dpr, dpr)
    const c = CELL_PT * scale
    ctx.fillStyle = 'rgba(236, 72, 153, 0.45)'
    for (let y = 0; y < diff.rows; y++)
      for (let x = 0; x < diff.cols; x++)
        if ((diff.cells[y * diff.cols + x] ?? 0) > threshold) ctx.fillRect(x * c, y * c, c, c)
    ctx.strokeStyle = 'rgb(220, 38, 38)'
    ctx.lineWidth = 2
    for (const [x0, y0, x1, y1] of boxes)
      ctx.strokeRect(x0 * scale - 2, y0 * scale - 2, (x1 - x0) * scale + 4, (y1 - y0) * scale + 4)
  }, [diff, threshold, scale, width, height, boxes])
  return (
    <canvas
      ref={ref}
      data-testid="compare-visual"
      data-regions={boxes.length}
      className="pointer-events-none absolute inset-0"
      style={{ width, height }}
    />
  )
}
