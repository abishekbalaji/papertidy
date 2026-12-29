import { useEffect, useState } from 'react'
import type { AnnotInfo, PageSize, ViewRotation } from '@shared/engine-types'
import { isReply } from '@shared/annotations/annot-geometry'
import { typeName } from '@shared/annotations/annot-names'
import { HANDLES, handlePoint, moveRect } from '@shared/annotations/annot-transform'
import { pageRectToPixels, pageToPixel } from '@shared/geometry'
import { turnedBox, turnedCorners, unturnedSize } from '@shared/signing/signatures'
import { CSS_PX_PER_PT } from '../core/layout'
import type { RenderService } from '../render-service'
import { annotSelection, loadAnnotations, useAnnotSelection, useFreshNote } from './annotation-store'
import { NotePopup } from './NotePopup'
import { FreeTextEditor, useFreeTextEdit } from './FreeTextEditor'
import type { CommandBus } from '../../state/commands'
import { useAnnotHover } from './hover'
import { useTransform } from './transform-store'

/**
 * Per-page annotation overlay: loads the page's annotations (for hit-testing
 * by the pointer router), outlines the selection and the hovered one, and
 * shows a tooltip with author and text. The annotations themselves are part
 * of the rendered page bitmap.
 */
export function AnnotationLayer({
  render,
  docId,
  page,
  version,
  size,
  zoom,
  rotation,
  commands
}: {
  commands: CommandBus
  render: RenderService
  docId: string
  page: number
  version: number
  size: PageSize
  zoom: number
  rotation: ViewRotation
}): React.JSX.Element | null {
  const [annots, setAnnots] = useState<readonly AnnotInfo[]>([])
  const selection = useAnnotSelection()
  const hover = useAnnotHover()
  const transform = useTransform((s) => s.draft)
  const fresh = useFreshNote((s) => s.id)
  const editing = useFreeTextEdit()
  useEffect(() => {
    let live = true
    void loadAnnotations(render, docId, page, version).then((list) => {
      if (!live) return
      setAnnots(list)
      annotSelection.retain(docId, page, list)
    })
    return () => {
      live = false
    }
  }, [render, docId, page, version])

  const view = { pageBounds: [0, 0, size.width, size.height] as const, scale: zoom * CSS_PX_PER_PT, rotation }
  const box = (a: AnnotInfo): readonly [number, number, number, number] => pageRectToPixels(a.rect, view)
  const selected = selection.docId === docId && selection.page === page ? selection.ids : []
  const hovered =
    hover.docId === docId && hover.page === page ? annots.find((a) => a.id === hover.id) : undefined
  const draft = transform?.docId === docId && transform.page === page ? transform : null
  /** The selection outline of `a`: where it is, or where the drag would put it. */
  const outline = (a: AnnotInfo): readonly [number, number, number, number] => {
    if (draft?.kind === 'move' && draft.ids.includes(a.id))
      return pageRectToPixels(moveRect(a.rect, draft.dx, draft.dy), view)
    if (draft?.kind === 'resize' && draft.id === a.id) return pageRectToPixels(draft.rect, view)
    if (draft?.kind === 'rotate' && draft.id === a.id && a.signature) {
      const [x0, y0, x1, y1] = a.rect
      const s = unturnedSize(a.rect, a.signature.aspect, a.signature.rotation)
      return pageRectToPixels(
        turnedBox([(x0 + x1) / 2, (y0 + y1) / 2], s.width, s.height, draft.rotation),
        view
      )
    }
    if (draft?.kind === 'vertices' && draft.id === a.id) {
      const xs = draft.vertices.map((v) => v[0])
      const ys = draft.vertices.map((v) => v[1])
      const pad = a.borderWidth / 2 + 2
      return pageRectToPixels(
        [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad],
        view
      )
    }
    if (draft?.kind === 'line' && draft.id === a.id) {
      const [p, q] = draft.line
      const pad = a.borderWidth / 2 + 2
      return pageRectToPixels(
        [
          Math.min(p[0], q[0]) - pad,
          Math.min(p[1], q[1]) - pad,
          Math.max(p[0], q[0]) + pad,
          Math.max(p[1], q[1]) + pad
        ],
        view
      )
    }
    return box(a)
  }
  const single = selected.length === 1 ? annots.find((a) => a.id === selected[0]) : undefined
  const px = (p: readonly [number, number]): readonly [number, number] => pageToPixel(p, view)

  return (
    <>
      {annots.map((a) => {
        const [x0, y0, x1, y1] = box(a)
        return (
          <div
            key={a.id}
            data-testid="annot"
            data-annot-id={a.id}
            data-annot-type={a.type}
            data-editable={a.editable}
            data-selected={selected.includes(a.id)}
            aria-hidden
            className="pointer-events-none absolute"
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
          />
        )
      })}
      {selected.map((id) => {
        const a = annots.find((x) => x.id === id)
        if (!a) return null
        const [x0, y0, x1, y1] = outline(a)
        return (
          <div
            key={`sel-${id}`}
            data-testid="annot-selection"
            className="pointer-events-none absolute rounded-[2px] outline-2 outline-offset-2 outline-sky-500 outline-dashed"
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
          />
        )
      })}
      {single?.resizable && !hasVertexHandles(single) && !draft && (
        <>
          {HANDLES.map((h) => {
            const [x, y] = px(handlePoint(single.rect, h))
            return (
              <div
                key={h}
                data-testid={`handle-${h}`}
                data-handle={h}
                data-annot-id={single.id}
                className="absolute z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[1px] border border-sky-600 bg-white"
                style={{ left: x, top: y, cursor: `${h}-resize` }}
              />
            )
          })}
        </>
      )}
      {single?.signature && single.movable && !draft && <RotateHandle annot={single} box={box(single)} />}
      {draft?.kind === 'marquee' &&
        (() => {
          const [x0, y0, x1, y1] = pageRectToPixels(
            [
              Math.min(draft.from[0], draft.to[0]),
              Math.min(draft.from[1], draft.to[1]),
              Math.max(draft.from[0], draft.to[0]),
              Math.max(draft.from[1], draft.to[1])
            ],
            view
          )
          return (
            <div
              data-testid="marquee"
              aria-hidden
              className="pointer-events-none absolute border border-dashed border-primary bg-primary/10"
              style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
            />
          )
        })()}
      {draft?.kind === 'rotate' &&
        (() => {
          const a = annots.find((x) => x.id === draft.id)
          if (!a?.signature) return null
          const [x0, y0, x1, y1] = a.rect
          const s = unturnedSize(a.rect, a.signature.aspect, a.signature.rotation)
          const corners = turnedCorners([(x0 + x1) / 2, (y0 + y1) / 2], s.width, s.height, draft.rotation)
          return (
            <svg
              data-testid="rotate-preview"
              className="pointer-events-none absolute inset-0 overflow-visible"
              width="100%"
              height="100%"
            >
              <polygon
                points={corners.map((c) => px(c).join(',')).join(' ')}
                fill="rgb(14 165 233 / 0.08)"
                stroke="rgb(14 165 233)"
                strokeWidth={1.5}
              />
            </svg>
          )
        })()}
      {single?.type === 'Line' && single.editable && single.line && !draft && (
        <>
          {single.line.map((p, i) => {
            const [x, y] = px(p)
            return (
              <div
                key={i}
                data-testid={`handle-end-${i}`}
                data-handle={`end-${i}`}
                data-annot-id={single.id}
                className="absolute z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-600 bg-white"
                style={{ left: x, top: y, cursor: 'move' }}
              />
            )
          })}
        </>
      )}
      {single && hasVertexHandles(single) && single.vertices && !draft && (
        <VertexHandles annot={single} px={px} docId={docId} page={page} commands={commands} />
      )}
      {draft?.kind === 'vertices' &&
        (() => {
          const a = annots.find((x) => x.id === draft.id)
          if (!a) return null
          const points = draft.vertices.map((v) => px(v).join(',')).join(' ')
          return (
            <svg
              data-testid="vertices-preview"
              className="pointer-events-none absolute inset-0 overflow-visible"
              width="100%"
              height="100%"
            >
              {a.type === 'Polygon' ? (
                <polygon
                  points={points}
                  fill="rgb(14 165 233 / 0.08)"
                  stroke="rgb(14 165 233)"
                  strokeWidth={1.5}
                />
              ) : (
                <polyline points={points} fill="none" stroke="rgb(14 165 233)" strokeWidth={1.5} />
              )}
            </svg>
          )
        })()}
      {editing.docId === docId &&
        (() => {
          const a = annots.find((x) => x.id === editing.id && x.type === 'FreeText')
          return a ? (
            <FreeTextEditor
              key={a.id}
              docId={docId}
              annot={a}
              at={box(a)}
              scale={view.scale}
              commands={commands}
            />
          ) : null
        })()}
      {single?.type === 'Text' && !isReply(single) && !draft && (
        <NotePopup
          key={`${single.id}|${single.contents}`}
          docId={docId}
          note={single}
          annots={annots}
          at={box(single)}
          autoFocus={fresh === single.id}
          commands={commands}
        />
      )}
      {hovered && !selected.includes(hovered.id) && (
        <div
          data-testid="annot-hover"
          className="pointer-events-none absolute rounded-[2px] outline-1 outline-offset-1 outline-sky-400/70"
          style={(() => {
            const [x0, y0, x1, y1] = box(hovered)
            return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 }
          })()}
        />
      )}
      {hovered && (hovered.author || hovered.contents || !hovered.editable) && (
        <AnnotTooltip
          annot={hovered}
          replies={annots.filter((r) => isReply(r) && r.inReplyTo === hovered.id)}
          at={box(hovered)}
        />
      )}
    </>
  )
}

/**
 * The rotation handle of a selected signature (M7): a knob above its top
 * edge, joined to it by a line. Dragging it turns the signature.
 */
function RotateHandle({
  annot,
  box
}: {
  annot: AnnotInfo
  /** The signature's box on screen. */
  box: readonly [number, number, number, number]
}): React.JSX.Element {
  // Straight up on screen, whatever the view rotation.
  const cx = (box[0] + box[2]) / 2
  const cy = box[1] - 22
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute w-px bg-sky-600"
        style={{ left: cx, top: cy, height: Math.max(0, box[1] - cy) }}
      />
      <div
        data-testid="handle-rotate"
        data-handle="rotate"
        data-annot-id={annot.id}
        title="Drag to turn (Shift: 15° steps)"
        className="absolute z-10 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-600 bg-white"
        style={{ left: cx, top: cy, cursor: 'grab' }}
      />
    </>
  )
}

function AnnotTooltip({
  annot,
  replies,
  at
}: {
  annot: AnnotInfo
  replies: readonly AnnotInfo[]
  at: readonly [number, number, number, number]
}): React.JSX.Element {
  const text = annot.contents.length > 280 ? `${annot.contents.slice(0, 280)}…` : annot.contents
  return (
    <div
      data-testid="annot-tooltip"
      role="tooltip"
      className="pointer-events-none absolute z-20 max-w-64 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={{ left: at[0], top: at[3] + 6 }}
    >
      <div className="font-medium">
        {annot.signature
          ? annot.signature.kind === 'initials'
            ? 'Initials'
            : 'Signature'
          : typeName(annot.type)}
        {annot.author ? ` · ${annot.author}` : ''}
      </div>
      {text && <div className="mt-0.5 whitespace-pre-wrap">{text}</div>}
      {replies.length > 0 && (
        <div className="mt-1 text-muted-foreground">
          {replies.length === 1 ? '1 reply' : `${replies.length} replies`}
        </div>
      )}
      {!annot.editable && !annot.signature && (
        <div className="mt-1 text-muted-foreground">
          {annot.locked ? 'Locked: can’t be changed.' : 'PaperTidy can show this annotation but not edit it.'}
        </div>
      )}
    </div>
  )
}

/** Polylines and polygons get a handle per vertex instead of box handles (M21). */
function hasVertexHandles(a: AnnotInfo): boolean {
  return (a.type === 'PolyLine' || a.type === 'Polygon') && a.editable && (a.vertices?.length ?? 0) > 0
}

/**
 * A handle on each vertex of the selected polyline or polygon (M21): drag
 * one to move it (the pointer handler does that), or focus one and use the
 * arrow keys (Shift: 10 pt). Each move is one undo step.
 */
function VertexHandles({
  annot,
  px,
  docId,
  page,
  commands
}: {
  annot: AnnotInfo
  px: (p: readonly [number, number]) => readonly [number, number]
  docId: string
  page: number
  commands: CommandBus
}): React.JSX.Element {
  const vertices = annot.vertices ?? []
  const nudge = (index: number, dx: number, dy: number): void => {
    const moved = vertices.map((v, i): [number, number] =>
      i === index ? [v[0] + dx, v[1] + dy] : [v[0], v[1]]
    )
    void commands.run(docId, { kind: 'setVertices', page, id: annot.id, vertices: moved })
  }
  return (
    <>
      {vertices.map((v, i) => {
        const [x, y] = px(v)
        return (
          <div
            key={i}
            role="button"
            tabIndex={0}
            aria-label={`Vertex ${i + 1} of ${vertices.length} (arrow keys move it)`}
            data-testid={`handle-vertex-${i}`}
            data-handle={`vertex-${i}`}
            data-annot-id={annot.id}
            className="absolute z-10 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-600 bg-white focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            style={{ left: x, top: y, cursor: 'move' }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 10 : 1
              // Page space is y-down in MuPDF's page coordinates, as on screen.
              const d: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                ArrowUp: [0, -step],
                ArrowDown: [0, step]
              }
              const m = d[e.key]
              if (!m) return
              e.preventDefault()
              e.stopPropagation()
              nudge(i, m[0], m[1])
            }}
          />
        )
      })}
    </>
  )
}
