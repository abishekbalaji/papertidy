import { useEffect, useState } from 'react'
import type { AnnotInfo, PageSize, ViewRotation } from '@shared/engine-types'
import { isReply } from '@shared/annot-geometry'
import { pageRectToPixels } from '@shared/geometry'
import { CSS_PX_PER_PT } from '../core/layout'
import type { RenderService } from '../render-service'
import { annotSelection, loadAnnotations, useAnnotSelection } from './annotation-store'
import { useAnnotHover } from './hover'

const TYPE_NAMES: Record<string, string> = {
  Text: 'Note',
  FreeText: 'Text box',
  Square: 'Rectangle',
  Circle: 'Ellipse',
  PolyLine: 'Polyline',
  StrikeOut: 'Strikethrough',
  FileAttachment: 'Attached file'
}

export function typeName(type: string): string {
  return TYPE_NAMES[type] ?? type
}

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
  rotation
}: {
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
        const [x0, y0, x1, y1] = box(a)
        return (
          <div
            key={`sel-${id}`}
            data-testid="annot-selection"
            className="pointer-events-none absolute rounded-[2px] outline-2 outline-offset-2 outline-sky-500 outline-dashed"
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
          />
        )
      })}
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
        {typeName(annot.type)}
        {annot.author ? ` · ${annot.author}` : ''}
      </div>
      {text && <div className="mt-0.5 whitespace-pre-wrap">{text}</div>}
      {replies.length > 0 && (
        <div className="mt-1 text-muted-foreground">
          {replies.length === 1 ? '1 reply' : `${replies.length} replies`}
        </div>
      )}
      {!annot.editable && (
        <div className="mt-1 text-muted-foreground">
          {annot.locked ? 'Locked: can’t be changed.' : 'Folio can show this annotation but not edit it.'}
        </div>
      )}
    </div>
  )
}
