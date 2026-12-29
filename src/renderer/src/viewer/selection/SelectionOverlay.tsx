import { useEffect, useState } from 'react'
import type { PageSize, PageText, ViewRotation } from '@shared/engine-types'
import { pageToPixel, type PageView } from '@shared/geometry'
import { CSS_PX_PER_PT } from '../core/layout'
import type { RenderService } from '../render-service'
import { useSelectionIsMatch } from '../search/search'
import { loadPageText, selection, useSelection } from './selection'

/** Polygon (CSS px within the page box) covering chars [s, e) of a line. */
function segment(line: PageText['lines'][number], s: number, e: number, view: PageView): string {
  const q = line.quads
  const a = s * 8
  const b = (e - 1) * 8
  const pts: [number, number][] = [
    [q[a] ?? 0, q[a + 1] ?? 0], // ul of first
    [q[b + 2] ?? 0, q[b + 3] ?? 0], // ur of last
    [q[b + 6] ?? 0, q[b + 7] ?? 0], // lr of last
    [q[a + 4] ?? 0, q[a + 5] ?? 0] // ll of first
  ]
  return pts
    .map((p) =>
      pageToPixel(p, view)
        .map((v) => v.toFixed(2))
        .join(',')
    )
    .join(' ')
}

/**
 * Draws the text selection on one page. Loading the page text here also
 * makes hit-testing ready for when the pointer arrives.
 */
export function SelectionOverlay({
  render,
  docId,
  page,
  size,
  zoom,
  rotation
}: {
  render: RenderService
  docId: string
  page: number
  size: PageSize
  zoom: number
  rotation: ViewRotation
}): React.JSX.Element | null {
  const [text, setText] = useState<PageText | null>(null)
  useSelection() // re-render when the selection changes
  const isMatch = useSelectionIsMatch(docId)
  useEffect(() => {
    let live = true
    void loadPageText(render, docId, page).then((t) => {
      if (live) setText(t)
    })
    return () => {
      live = false
    }
  }, [render, docId, page])

  const range = selection.range(docId)
  if (!text || !range || isMatch) return null
  const [start, end] = range
  if (page < start.page || page > end.page) return null
  const view: PageView = {
    pageBounds: [0, 0, size.width, size.height],
    scale: zoom * CSS_PX_PER_PT,
    rotation
  }
  const polys: string[] = []
  text.lines.forEach((line, li) => {
    if (page === start.page && li < start.line) return
    if (page === end.page && li > end.line) return
    const s = page === start.page && li === start.line ? start.char : 0
    const e = page === end.page && li === end.line ? end.char : line.text.length
    if (e > s) polys.push(segment(line, s, Math.min(e, line.text.length), view))
  })
  if (polys.length === 0) return null
  return (
    <svg
      data-testid="selection-overlay"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden
    >
      {polys.map((pts, i) => (
        <polygon key={i} points={pts} className="fill-sky-500/35 mix-blend-multiply dark:mix-blend-normal" />
      ))}
    </svg>
  )
}
