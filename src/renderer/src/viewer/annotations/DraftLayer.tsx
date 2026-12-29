import type { PageSize, ShapePoint, ViewRotation } from '@shared/engine-types'
import { pageToPixel } from '@shared/geometry'
import { dragBox } from '@shared/annotations/shapes'
import { CSS_PX_PER_PT } from '../core/layout'
import { useDraft } from './draft-store'
import { tools, useTools } from './tool-store'
import { defaultSignatureWidth } from '@shared/signing/signatures'
import { SignatureGlyph } from '../sign/SignaturePreview'

const css = (c: readonly number[]): string =>
  c.length === 0
    ? 'none'
    : `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/** The live preview of a shape being drawn on this page (M4). */
export function DraftLayer({
  docId,
  page,
  size,
  zoom,
  rotation
}: {
  docId: string
  page: number
  size: PageSize
  zoom: number
  rotation: ViewRotation
}): React.JSX.Element | null {
  const draft = useDraft((s) => s.draft)
  const signing = useTools((s) => s.signing) // and re-render when colours or widths change
  if (!draft || draft.docId !== docId || draft.page !== page) return null
  const view = { pageBounds: [0, 0, size.width, size.height] as const, scale: zoom * CSS_PX_PER_PT, rotation }
  if (draft.tool === 'fs-sign') {
    if (!signing || !draft.cursor) return null
    const p = signing.payload
    const w = defaultSignatureWidth(signing.entry.kind, p.width / p.height) * view.scale
    const [cx, cy] = pageToPixel(draft.cursor, view)
    return (
      <svg
        data-testid="signature-ghost"
        className="pointer-events-none absolute inset-0 overflow-visible opacity-60"
        width="100%"
        height="100%"
      >
        {/* Upright on the page: turned with the view. */}
        <g
          transform={`translate(${cx} ${cy}) rotate(${rotation}) scale(${w / p.width}) translate(${-p.width / 2} ${-p.height / 2})`}
        >
          <SignatureGlyph payload={p} />
          <rect
            width={p.width}
            height={p.height}
            fill="none"
            stroke="rgb(14 165 233)"
            strokeDasharray={`${4 * (p.width / w)} ${3 * (p.width / w)}`}
            strokeWidth={p.width / w}
          />
        </g>
      </svg>
    )
  }
  const px = (p: ShapePoint): string =>
    pageToPixel(p, view)
      .map((v) => v.toFixed(1))
      .join(',')
  // A crop box (M5) is drawn like a text box's outline.
  const tool =
    draft.tool === 'crop' || draft.tool === 'field' || draft.tool === 'redact' ? 'text' : draft.tool
  const stroke = css(tools.get().colors[tool])
  const fill = css(tools.fill(tool))
  const width = Math.max(1, tools.width(tool) * view.scale)
  const start = draft.points[0]
  const cursor = draft.cursor
  if (!start) return null

  let shape: React.JSX.Element | null = null
  switch (draft.tool) {
    case 'crop':
    case 'field':
    case 'redact':
    case 'text':
    case 'stamp':
    case 'rect':
    case 'ellipse': {
      if (!cursor) break
      const [x0, y0, x1, y1] = dragBox(start, cursor)
      // Corners through the view transform: right for any page or view rotation.
      const corners: ShapePoint[] = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1]
      ]
      if (draft.tool === 'redact')
        shape = (
          <polygon
            points={corners.map(px).join(' ')}
            fill="rgb(220 38 38 / 0.15)"
            stroke="rgb(220 38 38)"
            strokeWidth={1.5}
          />
        )
      else if (
        draft.tool === 'text' ||
        draft.tool === 'stamp' ||
        draft.tool === 'crop' ||
        draft.tool === 'field'
      ) {
        shape = (
          <polygon
            points={corners.map(px).join(' ')}
            fill="none"
            stroke="rgb(14 165 233)"
            strokeDasharray="4 3"
            strokeWidth={1}
          />
        )
      } else if (draft.tool === 'rect') {
        shape = <polygon points={corners.map(px).join(' ')} />
      } else {
        const c = pageToPixel([(x0 + x1) / 2, (y0 + y1) / 2], view)
        const a = pageToPixel([x1, (y0 + y1) / 2], view)
        const b = pageToPixel([(x0 + x1) / 2, y1], view)
        const rx = Math.hypot(a[0] - c[0], a[1] - c[1])
        const ry = Math.hypot(b[0] - c[0], b[1] - c[1])
        const turned = rotation % 180 !== 0
        shape = <ellipse cx={c[0]} cy={c[1]} rx={turned ? ry : rx} ry={turned ? rx : ry} />
      }
      break
    }
    case 'line':
    case 'arrow':
      if (cursor)
        shape = (
          <polyline
            points={`${px(start)} ${px(cursor)}`}
            markerEnd={draft.tool === 'arrow' ? 'url(#draft-arrow)' : undefined}
          />
        )
      break
    case 'pen':
      shape = <polyline points={draft.points.map(px).join(' ')} fill="none" strokeLinecap="round" />
      break
    case 'eraser':
      shape = (
        <polyline
          points={draft.points.map(px).join(' ')}
          fill="none"
          stroke="rgba(120, 120, 120, 0.35)"
          strokeWidth={12}
          strokeLinecap="round"
        />
      )
      break
    case 'polyline':
    case 'polygon':
      shape = (
        <polyline
          points={[...draft.points, ...(cursor ? [cursor] : [])].map(px).join(' ')}
          fill={draft.tool === 'polygon' ? fill : 'none'}
        />
      )
      break
  }
  return (
    <svg
      data-testid="draft-layer"
      className="pointer-events-none absolute inset-0 overflow-visible"
      width="100%"
      height="100%"
    >
      <defs>
        <marker
          id="draft-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto"
        >
          <path d="M0,0 L10,5 L0,10" fill="none" stroke={stroke} strokeWidth="1.5" />
        </marker>
      </defs>
      <g
        stroke={stroke}
        strokeWidth={width}
        fill={draft.tool === 'polyline' ? 'none' : fill}
        strokeLinejoin="round"
      >
        {shape}
      </g>
    </svg>
  )
}
