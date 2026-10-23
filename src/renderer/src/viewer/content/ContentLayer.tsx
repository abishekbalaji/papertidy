import { useEffect, useRef, useState } from 'react'
import type { ContentObjectInfo, PageSize, ViewRotation } from '@shared/engine-types'
import { pageRectToPixels, pageToPixel, pixelToPage } from '@shared/geometry'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import { CSS_PX_PER_PT } from '../core/layout'
import type { RenderService } from '../render-service'
import { commitText, writeText } from './actions'
import {
  contentEdit,
  loadContentObjects,
  styleFont,
  styleOf,
  useContentEdit,
  type TextEditing
} from './content-store'
import { LINE_HEIGHT } from '@shared/text-layout'
import { rgbCss, textCss } from './text-css'

type Pt = readonly [number, number]
type View = { pageBounds: readonly [number, number, number, number]; scale: number; rotation: ViewRotation }

/** A click (no drag) with the text tool makes a box this wide (points). */
const DEFAULT_WIDTH = 200
const MIN_WIDTH = 20
const DRAG_PX = 3

/**
 * Edit Content (M8), one page: outlines of the content Folio added, to
 * select, drag, widen (text), double-click to edit, and with the text tool,
 * a box to type into. Everything here is `data-content-edit`, so the
 * viewer's text selection and annotation tools leave it alone.
 */
export function ContentLayer({
  render,
  commands,
  docId,
  page,
  version,
  size,
  zoom,
  rotation
}: {
  render: RenderService
  commands: CommandBus
  docId: string
  page: number
  version: number
  size: PageSize
  zoom: number
  rotation: ViewRotation
}): React.JSX.Element | null {
  const on = useContentEdit((s) => s.on)
  const tool = useContentEdit((s) => s.tool)
  const selected = useContentEdit((s) =>
    s.selected?.docId === docId && s.selected.page === page ? s.selected.id : null
  )
  const editing = useContentEdit((s) =>
    s.editing?.docId === docId && s.editing.page === page ? s.editing : null
  )
  const [objects, setObjects] = useState<readonly ContentObjectInfo[]>([])
  const [drag, setDrag] = useState<{ id: number; dx: number; dy: number; width: number | null } | null>(null)
  const [draft, setDraft] = useState<readonly [number, number, number, number] | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    void loadContentObjects(render, docId, page, version).then((list) => {
      if (live) setObjects(list)
    })
    return () => {
      live = false
    }
  }, [on, render, docId, page, version])
  if (!on) return null

  const view: View = { pageBounds: [0, 0, size.width, size.height], scale: zoom * CSS_PX_PER_PT, rotation }
  const toPage = (e: { clientX: number; clientY: number }): Pt => {
    const r = ref.current?.getBoundingClientRect()
    return pixelToPage([e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)], view)
  }

  /** The text tool: drag a box (or click for a default width), then type. */
  const onDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (tool !== 'text' || e.button !== 0 || e.target !== e.currentTarget) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = toPage(e)
    setDraft([p[0], p[1], p[0], p[1]])
  }
  const onMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!draft) return
    const p = toPage(e)
    setDraft([draft[0], draft[1], p[0], p[1]])
  }
  const onUp = (): void => {
    if (!draft) return
    const [x0, y0, x1, y1] = draft
    setDraft(null)
    const dragged = Math.abs(x1 - x0) * view.scale > DRAG_PX
    const x = dragged ? Math.min(x0, x1) : x0
    const y = dragged ? Math.min(y0, y1) : y0
    const width = Math.min(size.width - x, dragged ? Math.max(MIN_WIDTH, Math.abs(x1 - x0)) : DEFAULT_WIDTH)
    contentEdit.setTool('select')
    contentEdit.edit({
      docId,
      page,
      id: null,
      x,
      y,
      width: Math.max(MIN_WIDTH, width),
      text: '',
      style: contentEdit.get().style
    })
  }

  return (
    <div
      ref={ref}
      data-content-edit
      data-testid="content-layer"
      className="absolute inset-0"
      style={{
        pointerEvents: tool === 'text' ? 'auto' : 'none',
        cursor: tool === 'text' ? 'text' : undefined
      }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
    >
      {objects.map((o) => {
        if (editing?.id === o.id) return null
        const d = drag?.id === o.id ? drag : null
        const rect: [number, number, number, number] = [
          o.rect[0] + (d?.dx ?? 0),
          o.rect[1] + (d?.dy ?? 0),
          d?.width != null ? o.rect[0] + d.width : o.rect[2] + (d?.dx ?? 0),
          o.rect[3] + (d?.dy ?? 0)
        ]
        const [x0, y0, x1, y1] = pageRectToPixels(rect, view)
        const isSel = selected === o.id
        return (
          <div
            key={o.id}
            data-content-edit
            data-testid="content-object"
            data-content-id={o.id}
            data-kind={o.kind}
            aria-label={o.kind === 'text' ? `Text: ${o.text?.text.slice(0, 40) ?? ''}` : 'Added content'}
            className={cn(
              'pointer-events-auto absolute cursor-move outline-1 outline-sky-400/60 outline-dashed hover:outline-sky-500',
              isSel && 'outline-2 outline-sky-600'
            )}
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.stopPropagation()
              e.preventDefault()
              contentEdit.select(docId, page, o.id)
              const start = toPage(e)
              const el = e.currentTarget
              el.setPointerCapture(e.pointerId)
              let moved = false
              const move = (ev: PointerEvent): void => {
                const p = toPage(ev)
                if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) * view.scale < DRAG_PX) return
                moved = true
                setDrag({ id: o.id, dx: p[0] - start[0], dy: p[1] - start[1], width: null })
              }
              const up = (ev: PointerEvent): void => {
                el.removeEventListener('pointermove', move)
                el.removeEventListener('pointerup', up)
                setDrag(null)
                if (!moved) return
                const p = toPage(ev)
                void commands.run(docId, {
                  kind: 'moveContent',
                  page,
                  ids: [o.id],
                  dx: p[0] - start[0],
                  dy: p[1] - start[1]
                })
              }
              el.addEventListener('pointermove', move)
              el.addEventListener('pointerup', up)
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              if (o.kind !== 'text' || !o.text) return
              const style = styleOf(o.text)
              contentEdit.edit({
                docId,
                page,
                id: o.id,
                x: o.rect[0],
                y: o.rect[1],
                width: o.width,
                text: o.text.text,
                style
              })
            }}
          >
            {isSel && o.kind === 'text' && o.text && (
              <div
                data-content-edit
                data-testid="content-handle-width"
                title="Drag to change the width"
                className="absolute top-1/2 -right-1.5 h-4 w-2 -translate-y-1/2 cursor-ew-resize rounded-[1px] border border-sky-600 bg-white"
                onPointerDown={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                  const start = toPage(e)
                  const el = e.currentTarget
                  el.setPointerCapture(e.pointerId)
                  const width = (p: Pt): number => Math.max(MIN_WIDTH, o.width + p[0] - start[0])
                  const move = (ev: PointerEvent): void => {
                    setDrag({ id: o.id, dx: 0, dy: 0, width: width(toPage(ev)) })
                  }
                  const up = (ev: PointerEvent): void => {
                    el.removeEventListener('pointermove', move)
                    el.removeEventListener('pointerup', up)
                    setDrag(null)
                    const w = width(toPage(ev))
                    const spec = o.text
                    if (spec && Math.abs(w - o.width) > 0.5)
                      void writeText(render, commands, docId, page, spec, { id: o.id, width: w })
                  }
                  el.addEventListener('pointermove', move)
                  el.addEventListener('pointerup', up)
                }}
              />
            )}
          </div>
        )
      })}
      {draft &&
        (() => {
          const [x0, y0, x1, y1] = pageRectToPixels(draft, view)
          return (
            <div
              className="pointer-events-none absolute border border-dashed border-sky-500"
              style={{ left: x0, top: y0, width: Math.max(2, x1 - x0), height: Math.max(16, y1 - y0) }}
            />
          )
        })()}
      {editing && (
        <TextBoxEditor
          key={`${editing.id ?? 'new'}`}
          e={editing}
          view={view}
          render={render}
          commands={commands}
        />
      )}
    </div>
  )
}

/**
 * Typing a text box in place: a text area over the box, in the box's font
 * (or the closest the browser has), size and colour, laid out like the page
 * will be (1.2 line height, no padding). Leaving it (or Ctrl+Enter) writes it;
 * Esc drops the changes.
 */
function TextBoxEditor({
  e,
  view,
  render,
  commands
}: {
  e: TextEditing
  view: View
  render: RenderService
  commands: CommandBus
}): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  const busy = useRef(false)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  const [left, top] = pageToPixel([e.x, e.y], view)
  const font = textCss(e.style, styleFont(e.style))
  const finish = async (save: boolean): Promise<void> => {
    if (busy.current) return
    busy.current = true
    const now = contentEdit.get().editing ?? e
    if (!save || (await commitText(render, commands, now))) contentEdit.edit(null)
    else ref.current?.focus()
    busy.current = false
  }
  return (
    <textarea
      ref={ref}
      data-content-edit
      data-testid="content-text-editor"
      aria-label="Text"
      className="pointer-events-auto absolute z-30 resize-none overflow-hidden bg-white p-0 outline-2 outline-sky-500 [field-sizing:content]"
      style={{
        left,
        top,
        width: e.width * view.scale,
        minHeight: e.style.size * LINE_HEIGHT * view.scale,
        transform: view.rotation ? `rotate(${view.rotation}deg)` : undefined,
        transformOrigin: '0 0',
        ...font,
        fontSize: e.style.size * view.scale,
        lineHeight: LINE_HEIGHT,
        color: rgbCss(e.style.color),
        textAlign: e.style.align
      }}
      value={e.text}
      onChange={(ev) => {
        contentEdit.edit({ ...e, text: ev.target.value })
      }}
      onPointerDown={(ev) => {
        ev.stopPropagation()
      }}
      onBlur={(ev) => {
        // Choosing a font or size in the toolbar keeps typing going.
        if (ev.relatedTarget?.closest('[data-edit-toolbar]')) return
        void finish(true)
      }}
      onKeyDown={(ev) => {
        ev.stopPropagation()
        if (ev.key === 'Escape') {
          ev.preventDefault()
          void finish(false)
        } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
          ev.preventDefault()
          void finish(true)
        }
      }}
    />
  )
}
