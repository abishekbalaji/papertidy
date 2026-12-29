import { useEffect, useRef, useState } from 'react'
import type { ContentObjectInfo, EditableLink, PageSize, TextLine, ViewRotation } from '@shared/engine-types'
import { pageRectToPixels, pageToPixel, pixelToPage } from '@shared/geometry'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import { CSS_PX_PER_PT } from '../core/layout'
import type { RenderService } from '../render-service'
import { commitText, writeText } from './actions'
import {
  contentEdit,
  loadContentObjects,
  loadEditableLinks,
  styleFont,
  styleOf,
  useContentEdit,
  type TextEditing
} from './content-store'
import { LINE_HEIGHT } from '@shared/text/text-layout'
import { loadPageText, peekPageText } from '../selection/selection'
import { rgbCss, textCss } from './text-css'
import { TextLineEditor } from './TextLineEditor'
import { LineNavigator } from './LineNavigator'
import { useViews } from '../view-store'

type Pt = readonly [number, number]
type View = { pageBounds: readonly [number, number, number, number]; scale: number; rotation: ViewRotation }

/** A click (no drag) with the text tool makes a box this wide (points). */
const DEFAULT_WIDTH = 200
const MIN_WIDTH = 20
const DRAG_PX = 3

/**
 * Edit Content (M8), one page: outlines of the content PaperTidy added, to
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
  const line = useContentEdit((s) => (s.line?.docId === docId && s.line.page === page ? s.line : null))
  const replaced = useContentEdit((s) => s.replaced[docId])
  // Edit Text's keyboard line group: on the page asked for, else the current page.
  const keyboardPage = useContentEdit((s) => (s.lineFocus?.docId === docId ? s.lineFocus.page : null))
  const currentPage = useViews((s) => s.views[docId]?.page ?? 0)
  const [pageLines, setPageLines] = useState<readonly TextLine[]>([])
  const [hover, setHover] = useState<readonly [number, number, number, number] | null>(null)
  const [objects, setObjects] = useState<readonly ContentObjectInfo[]>([])
  const [links, setLinks] = useState<readonly EditableLink[]>([])
  const [drag, setDrag] = useState<{
    id: number
    dx: number
    dy: number
    width: number | null
    rect?: readonly [number, number, number, number]
  } | null>(null)
  const [draft, setDraft] = useState<readonly [number, number, number, number] | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    void loadContentObjects(render, docId, page, version).then((list) => {
      if (live) setObjects(list)
    })
    void loadEditableLinks(render, docId, page, version).then((list) => {
      if (live) setLinks(list)
    })
    return () => {
      live = false
    }
  }, [on, render, docId, page, version])
  // Edit Text: the page's lines, for the outline under the pointer and the keyboard.
  useEffect(() => {
    if (!on || tool !== 'edittext') return
    let live = true
    void loadPageText(render, docId, page).then((t) => {
      if (live) setPageLines(t.lines)
    })
    return () => {
      live = false
    }
  }, [on, tool, render, docId, page, version])
  if (!on) return null

  const view: View = { pageBounds: [0, 0, size.width, size.height], scale: zoom * CSS_PX_PER_PT, rotation }
  const toPage = (e: { clientX: number; clientY: number }): Pt => {
    const r = ref.current?.getBoundingClientRect()
    return pixelToPage([e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)], view)
  }

  /** Edit Text: the smallest line of the page's text under a page-space point. */
  const lineBoxAt = (p: Pt): readonly [number, number, number, number] | null => {
    let best: readonly [number, number, number, number] | null = null
    for (const l of peekPageText(docId, page)?.lines ?? []) {
      const [x0, y0, x1, y1] = l.bbox
      if (p[0] < x0 - 1 || p[0] > x1 + 1 || p[1] < y0 - 1 || p[1] > y1 + 1) continue
      if (!best || (x1 - x0) * (y1 - y0) < (best[2] - best[0]) * (best[3] - best[1])) best = l.bbox
    }
    return best
  }
  /** Edit Text: opens the line under the click, with what editing it will do. */
  const openLine = async (p: Pt): Promise<void> => {
    const r = await render.host.textLineAt(docId, page, p[0], p[1])
    if (!r.ok || !r.value) return
    setHover(null)
    contentEdit.editLine({ docId, page, info: r.value, text: r.value.text })
  }

  /** The text tool: drag a box (or click for a default width), then type. */
  const onDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (tool === 'select' || e.button !== 0 || e.target !== e.currentTarget) return
    e.preventDefault()
    if (tool === 'edittext') {
      // The press keeps focus where it is (preventDefault): a line being typed is written first.
      const active = document.activeElement
      if (
        contentEdit.get().line &&
        active instanceof HTMLElement &&
        active.dataset['testid'] === 'line-editor'
      )
        active.blur()
      void openLine(toPage(e))
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = toPage(e)
    setDraft([p[0], p[1], p[0], p[1]])
  }
  const onMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (tool === 'edittext') {
      const box = line ? null : lineBoxAt(toPage(e))
      if (box !== hover) setHover(box)
      return
    }
    if (!draft) return
    const p = toPage(e)
    setDraft([draft[0], draft[1], p[0], p[1]])
  }
  const onUp = (): void => {
    if (!draft) return
    const [x0, y0, x1, y1] = draft
    setDraft(null)
    const dragged = Math.abs(x1 - x0) * view.scale > DRAG_PX
    if (tool === 'link') {
      // A dragged area, or a 120 × 20 pt one at the click; then where it goes.
      const rect: [number, number, number, number] =
        dragged && Math.abs(y1 - y0) * view.scale > DRAG_PX
          ? [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]
          : [x0, y0, Math.min(size.width, x0 + 120), Math.min(size.height, y0 + 20)]
      contentEdit.setTool('select')
      contentEdit.linkDialog({ docId, page, id: null, rect, target: null })
      return
    }
    if (tool === 'image') {
      void placeImage(
        dragged ? [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)] : null,
        [x0, y0]
      )
      return
    }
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

  /** The chosen picture: fitted in the dragged box, or 200 pt on its long side at the click; on the page. */
  const placeImage = async (box: readonly [number, number, number, number] | null, at: Pt): Promise<void> => {
    const img = contentEdit.get().image
    if (!img) return
    const aspect = img.width / img.height
    let [bx0, by0, bw, bh] = box
      ? [box[0], box[1], box[2] - box[0], box[3] - box[1]]
      : [at[0], at[1], 200, 200]
    bw = Math.min(bw, size.width)
    bh = Math.min(bh, size.height)
    const w = Math.min(bw, bh * aspect)
    const h = w / aspect
    bx0 = Math.max(0, Math.min(bx0, size.width - w))
    by0 = Math.max(0, Math.min(by0, size.height - h))
    contentEdit.setTool('select')
    const r = await commands.runEdit(docId, {
      kind: 'addImage',
      page,
      rect: [bx0, by0, bx0 + w, by0 + h],
      image: img.bytes
    })
    const id = r.ok ? r.value.created[0] : undefined
    if (id !== undefined) contentEdit.select(docId, page, id, 'image')
  }

  return (
    <div
      ref={ref}
      data-content-edit
      data-testid="content-layer"
      className="absolute inset-0"
      style={{
        pointerEvents: tool === 'select' ? 'none' : 'auto',
        cursor:
          tool === 'text' || tool === 'edittext'
            ? 'text'
            : tool === 'image'
              ? 'copy'
              : tool === 'link'
                ? 'crosshair'
                : undefined
      }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => {
        setHover(null)
      }}
    >
      {tool === 'edittext' &&
        !line &&
        hover &&
        (() => {
          const [x0, y0, x1, y1] = pageRectToPixels(hover, view)
          return (
            <div
              data-testid="line-hover"
              className="pointer-events-none absolute rounded-[1px] outline-1 outline-sky-500 outline-solid"
              style={{ left: x0 - 1, top: y0 - 1, width: x1 - x0 + 2, height: y1 - y0 + 2 }}
            />
          )
        })()}
      {links.map((l) => (
        <LinkBox
          key={`link-${l.id}`}
          link={l}
          view={view}
          selected={selected === l.id}
          toPage={toPage}
          onSelect={() => {
            contentEdit.select(docId, page, l.id, 'link')
          }}
          onChange={(rect) => void commands.run(docId, { kind: 'editLink', page, id: l.id, rect })}
          onOpen={() => {
            contentEdit.linkDialog({ docId, page, id: l.id, rect: l.rect, target: l.target })
          }}
        />
      ))}
      {objects.map((o) => {
        if (editing?.id === o.id) return null
        const d = drag?.id === o.id ? drag : null
        const rect: readonly [number, number, number, number] = d?.rect ?? [
          o.rect[0] + (d?.dx ?? 0),
          o.rect[1] + (d?.dy ?? 0),
          d?.width != null ? o.rect[0] + d.width : o.rect[2] + (d?.dx ?? 0),
          o.rect[3] + (d?.dy ?? 0)
        ]
        const [x0, y0, x1, y1] = pageRectToPixels(rect, view)
        const isSel = selected === o.id
        const note = replaced?.[o.id]
        return (
          <div
            key={o.id}
            data-content-edit
            data-testid="content-object"
            data-content-id={o.id}
            data-kind={o.kind}
            data-editable={o.editable}
            data-replaced={note ? true : undefined}
            aria-label={o.kind === 'text' ? `Text: ${o.text?.text.slice(0, 40) ?? ''}` : 'Image'}
            title={note ?? (o.editable ? undefined : 'Part of a group: PaperTidy can’t change this picture.')}
            className={cn(
              'group pointer-events-auto absolute outline-1 outline-dashed',
              o.editable
                ? 'cursor-move outline-sky-400/60 hover:outline-sky-500'
                : 'cursor-not-allowed outline-neutral-400/60',
              note && 'outline-amber-500/70 hover:outline-amber-600',
              tool === 'edittext' && o.kind === 'text' && 'cursor-text',
              isSel && 'outline-2 outline-sky-600'
            )}
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !o.editable) return
              e.stopPropagation()
              e.preventDefault()
              // Edit Text on text PaperTidy added: its own editor.
              if (tool === 'edittext' && o.kind === 'text' && o.text) {
                contentEdit.edit({
                  docId,
                  page,
                  id: o.id,
                  x: o.rect[0],
                  y: o.rect[1],
                  width: o.width,
                  text: o.text.text,
                  style: styleOf(o.text)
                })
                return
              }
              contentEdit.select(docId, page, o.id, o.kind)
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
            {note && (
              <span
                data-testid="replaced-marker"
                className="pointer-events-none absolute -top-4 left-0 hidden rounded-sm bg-amber-100 px-1 text-[10px] leading-4 whitespace-nowrap text-amber-950 group-hover:block dark:bg-amber-950 dark:text-amber-100"
              >
                Replaced
              </span>
            )}
            {isSel && o.kind === 'image' && o.editable && (
              <div
                data-content-edit
                data-testid="content-handle-corner"
                title="Drag to resize (Shift: freely)"
                className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-[1px] border border-sky-600 bg-white"
                onPointerDown={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                  const start = toPage(e)
                  const el = e.currentTarget
                  el.setPointerCapture(e.pointerId)
                  const [ox0, oy0, ox1, oy1] = o.rect
                  const aspect = (ox1 - ox0) / (oy1 - oy0 || 1)
                  const box = (p: Pt, free: boolean): [number, number, number, number] => {
                    let w = Math.max(4, ox1 - ox0 + p[0] - start[0])
                    let h = Math.max(4, oy1 - oy0 + p[1] - start[1])
                    if (!free) {
                      // Keep the proportions: follow whichever side moved more.
                      if (w / aspect > h) h = w / aspect
                      else w = h * aspect
                    }
                    return [ox0, oy0, ox0 + w, oy0 + h]
                  }
                  const move = (ev: PointerEvent): void => {
                    setDrag({ id: o.id, dx: 0, dy: 0, width: null, rect: box(toPage(ev), ev.shiftKey) })
                  }
                  const up = (ev: PointerEvent): void => {
                    el.removeEventListener('pointermove', move)
                    el.removeEventListener('pointerup', up)
                    setDrag(null)
                    const rect = box(toPage(ev), ev.shiftKey)
                    if (Math.abs(rect[2] - ox1) + Math.abs(rect[3] - oy1) > 0.5)
                      void commands.run(docId, { kind: 'resizeContent', page, id: o.id, rect })
                  }
                  el.addEventListener('pointermove', move)
                  el.addEventListener('pointerup', up)
                }}
              />
            )}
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
      {tool === 'edittext' && page === (keyboardPage ?? currentPage) && (
        <LineNavigator
          docId={docId}
          page={page}
          lines={pageLines}
          view={view}
          objects={objects}
          render={render}
        />
      )}
      {line && (
        <TextLineEditor key={line.info.text} e={line} view={view} render={render} commands={commands} />
      )}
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
 * A link in Edit Content (M8): drag to move it, its corner to resize it,
 * double-click to change where it goes.
 */
function LinkBox({
  link,
  view,
  selected,
  toPage,
  onSelect,
  onChange,
  onOpen
}: {
  link: EditableLink
  view: View
  selected: boolean
  toPage: (e: { clientX: number; clientY: number }) => Pt
  onSelect: () => void
  onChange: (rect: readonly [number, number, number, number]) => void
  onOpen: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<readonly [number, number, number, number] | null>(null)
  const [x0, y0, x1, y1] = pageRectToPixels(preview ?? link.rect, view)
  /** Follows the pointer from a press; `shape` turns the page-space offset into the new box. */
  const track = (
    e: React.PointerEvent<HTMLElement>,
    shape: (dx: number, dy: number) => readonly [number, number, number, number]
  ): void => {
    e.stopPropagation()
    e.preventDefault()
    onSelect()
    const start = toPage(e)
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    let moved = false
    const move = (ev: PointerEvent): void => {
      const p = toPage(ev)
      if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) * view.scale < DRAG_PX) return
      moved = true
      setPreview(shape(p[0] - start[0], p[1] - start[1]))
    }
    const up = (ev: PointerEvent): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      setPreview(null)
      if (!moved) return
      const p = toPage(ev)
      onChange(shape(p[0] - start[0], p[1] - start[1]))
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const [rx0, ry0, rx1, ry1] = link.rect
  const where =
    link.target.kind === 'page'
      ? `Goes to page ${link.target.page + 1}`
      : link.target.kind === 'uri'
        ? `Goes to ${link.target.uri}`
        : 'Goes somewhere PaperTidy can’t show'
  return (
    <div
      data-content-edit
      data-testid="content-link"
      data-link-id={link.id}
      aria-label={`Link. ${where}`}
      title={`${where}. Double-click to change.`}
      className={cn(
        'pointer-events-auto absolute cursor-move bg-violet-400/10 outline-1 outline-violet-500/70 outline-dashed hover:bg-violet-400/20',
        selected && 'outline-2 outline-violet-600'
      )}
      style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
      onPointerDown={(e) => {
        if (e.button === 0) track(e, (dx, dy) => [rx0 + dx, ry0 + dy, rx1 + dx, ry1 + dy])
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
    >
      {selected && (
        <div
          data-content-edit
          data-testid="link-handle-corner"
          className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-[1px] border border-violet-600 bg-white"
          onPointerDown={(e) => {
            track(e, (dx, dy) => [rx0, ry0, Math.max(rx0 + 4, rx1 + dx), Math.max(ry0 + 4, ry1 + dy)])
          }}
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
    if (!save || (await commitText(render, commands, now))) {
      contentEdit.edit(null)
      // Opened from Edit Text's line group: focus goes back to that line.
      if (e.returnTo) contentEdit.focusLine(e.returnTo)
    } else ref.current?.focus()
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
