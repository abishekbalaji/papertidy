import { useEffect, useRef } from 'react'
import type { ContentObjectInfo, TextLine, ViewRotation } from '@shared/engine-types'
import { pageRectToPixels } from '@shared/geometry'
import type { RenderService } from '../render-service'
import { loadPageText } from '../selection/selection'
import { revealHit } from '../viewer-debug'
import { views } from '../view-store'
import { contentEdit, styleOf, useContentEdit, type LineTarget } from './content-store'

type View = { pageBounds: readonly [number, number, number, number]; scale: number; rotation: ViewRotation }
type Box = readonly [number, number, number, number]

const quadOf = (b: Box): number[] => [b[0], b[1], b[2], b[1], b[0], b[3], b[2], b[3]]
const middle = (b: Box): [number, number] => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]

/** How far pages are searched for one with text (a scan's run of image pages). */
const MAX_SKIP = 50

/** The line a target names: by box (the nearest middle), else by index (−1: the last). */
function resolve(t: LineTarget, lines: readonly TextLine[]): number {
  if (lines.length === 0) return -1
  if (t.bbox) {
    const [x, y] = middle(t.bbox)
    let best = 0
    let bestD = Infinity
    lines.forEach((l, k) => {
      const [lx, ly] = middle(l.bbox)
      const d = Math.hypot(lx - x, ly - y)
      if (d < bestD) {
        best = k
        bestD = d
      }
    })
    return best
  }
  return t.index < 0 ? lines.length - 1 : Math.min(t.index, lines.length - 1)
}

/**
 * Moves keyboard focus to the first (or last) line of the nearest page with
 * text from `from`, going `dir`; `from` itself counts when `inclusive`.
 * Scrolls there, so that page's line group is drawn and takes the focus.
 */
export async function focusPageLines(
  render: RenderService,
  docId: string,
  from: number,
  dir: 1 | -1,
  edge: 'first' | 'last',
  inclusive = false
): Promise<void> {
  const count = views.get(docId)?.sizes.length ?? 0
  for (let k = inclusive ? 0 : 1; k <= MAX_SKIP; k++) {
    const p = from + dir * k
    if (p < 0 || p >= count) return
    const text = await loadPageText(render, docId, p)
    const line = edge === 'first' ? text.lines[0] : text.lines[text.lines.length - 1]
    if (!line) continue
    revealHit(docId, p, quadOf(line.bbox))
    contentEdit.focusLine({ docId, page: p, index: edge === 'first' ? 0 : -1 })
    return
  }
}

/**
 * Edit Text from the keyboard (X1, D-045): the page's lines as one tab stop
 * (like the tab and mode bars, D-042). Up and Down move line by line and
 * on to the next or previous page; Page Up and Down jump a page; Home and
 * End go to the page's first and last line; Enter (or Space) edits the line,
 * or opens a text box PaperTidy added in its own editor. Focus comes back to
 * the line when the editor closes. Mouse clicks go through to the page.
 */
export function LineNavigator({
  docId,
  page,
  lines,
  view,
  objects,
  render
}: {
  docId: string
  page: number
  lines: readonly TextLine[]
  view: View
  objects: readonly ContentObjectInfo[]
  render: RenderService
}): React.JSX.Element | null {
  const focus = useContentEdit((s) =>
    s.lineFocus?.docId === docId && s.lineFocus.page === page ? s.lineFocus : null
  )
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const applied = useRef(0)
  const current = focus ? resolve(focus, lines) : 0

  // A focus request for this page: once, when its lines are here. One by box (after an edit)
  // is placed again when the page's lines come back changed, unless focus has moved on.
  const appliedLines = useRef<readonly TextLine[] | null>(null)
  useEffect(() => {
    if (!focus || lines.length === 0) return
    if (focus.seq === applied.current) {
      if (!focus.bbox || lines === appliedLines.current) return
      const active = document.activeElement
      const ours = active === document.body || refs.current.some((r) => r === active)
      if (!ours) return
    }
    applied.current = focus.seq
    appliedLines.current = lines
    const k = resolve(focus, lines)
    const line = lines[k]
    if (!line) return
    refs.current[k]?.focus({ preventScroll: true })
    revealHit(docId, page, quadOf(line.bbox))
  }, [focus, lines, docId, page])

  if (lines.length === 0) return null

  const open = async (k: number): Promise<void> => {
    const line = lines[k]
    if (!line) return
    const returnTo: LineTarget = { docId, page, index: k, bbox: line.bbox }
    const [x, y] = middle(line.bbox)
    // Text PaperTidy added: its own editor, as a click does.
    const box = objects.find(
      (o) =>
        o.kind === 'text' &&
        o.editable &&
        x >= o.rect[0] &&
        x <= o.rect[2] &&
        y >= o.rect[1] &&
        y <= o.rect[3]
    )
    if (box?.text) {
      contentEdit.edit({
        docId,
        page,
        id: box.id,
        x: box.rect[0],
        y: box.rect[1],
        width: box.width,
        text: box.text.text,
        style: styleOf(box.text),
        returnTo
      })
      return
    }
    const r = await render.host.textLineAt(docId, page, x, y)
    if (r.ok && r.value) contentEdit.editLine({ docId, page, info: r.value, text: r.value.text, returnTo })
  }

  const onKey =
    (k: number) =>
    (e: React.KeyboardEvent): void => {
      const to = (index: number): void => {
        contentEdit.focusLine({ docId, page, index })
      }
      switch (e.key) {
        case 'ArrowDown':
          if (k + 1 < lines.length) to(k + 1)
          else void focusPageLines(render, docId, page, 1, 'first')
          break
        case 'ArrowUp':
          if (k > 0) to(k - 1)
          else void focusPageLines(render, docId, page, -1, 'last')
          break
        case 'PageDown':
          void focusPageLines(render, docId, page, 1, 'first')
          break
        case 'PageUp':
          void focusPageLines(render, docId, page, -1, 'first')
          break
        case 'Home':
          to(0)
          break
        case 'End':
          to(lines.length - 1)
          break
        case 'Enter':
        case ' ':
          void open(k)
          break
        default:
          return
      }
      // The viewer's own keys (scrolling, paging) stay out of it.
      e.preventDefault()
      e.stopPropagation()
    }

  return (
    <div
      role="group"
      aria-label={`Lines on page ${page + 1}`}
      data-testid="line-group"
      data-content-edit
      className="pointer-events-none absolute inset-0"
    >
      {lines.map((l, k) => {
        const [x0, y0, x1, y1] = pageRectToPixels(l.bbox, view)
        return (
          <button
            key={k}
            ref={(el) => {
              refs.current[k] = el
            }}
            type="button"
            tabIndex={k === current ? 0 : -1}
            data-testid="line-item"
            data-index={k}
            aria-label={`Line ${k + 1} of ${lines.length}: ${l.text.trim()}`}
            className="pointer-events-none absolute rounded-[1px] bg-transparent outline-none focus-visible:outline-2 focus-visible:outline-sky-600 focus-visible:outline-solid"
            style={{ left: x0 - 1, top: y0 - 1, width: x1 - x0 + 2, height: y1 - y0 + 2 }}
            onFocus={() => {
              if (k !== current) contentEdit.focusLine({ docId, page, index: k })
            }}
            onKeyDown={onKey(k)}
          />
        )
      })}
    </div>
  )
}
