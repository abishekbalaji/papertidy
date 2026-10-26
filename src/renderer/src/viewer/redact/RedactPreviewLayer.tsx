import type { PageSize, ViewRotation } from '@shared/engine-types'
import { pageToPixel, type PageView } from '@shared/geometry'
import { CSS_PX_PER_PT } from '../core/layout'
import { useMarks, useRedact } from './redact-store'

const css = (c: readonly number[]): string =>
  `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/**
 * Redact > Preview (M10): each mark on this page drawn as it will look
 * once applied (the fill, and the label in the mark's largest box).
 */
export function RedactPreviewLayer({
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
  const on = useRedact((s) => s.on && s.preview)
  const options = useRedact((s) => s.options)
  const list = useMarks((s) => s.byDoc[docId])
  if (!on || !list) return null
  const mine = list.filter((m) => m.page === page)
  if (mine.length === 0) return null
  const view: PageView = {
    pageBounds: [0, 0, size.width, size.height],
    scale: zoom * CSS_PX_PER_PT,
    rotation
  }
  const [r, g, b] = options.fill
  const dark = 0.299 * r + 0.587 * g + 0.114 * b < 0.5
  const label = options.label?.trim() ?? ''
  /** A page-space box as a screen rectangle. */
  const screen = (box: readonly number[]): { x: number; y: number; w: number; h: number } => {
    const a = pageToPixel([box[0] ?? 0, box[1] ?? 0], view)
    const c = pageToPixel([box[2] ?? 0, box[3] ?? 0], view)
    return {
      x: Math.min(a[0], c[0]),
      y: Math.min(a[1], c[1]),
      w: Math.abs(c[0] - a[0]),
      h: Math.abs(c[1] - a[1])
    }
  }
  return (
    <svg
      data-testid="redact-preview"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden
    >
      {mine.map((m) => {
        const rects = m.boxes.map(screen)
        const largest = rects.reduce(
          (best, x) => (x.w * x.h > best.w * best.h ? x : best),
          rects[0] ?? { x: 0, y: 0, w: 0, h: 0 }
        )
        // Like the applied label: as large as fits, at most 24 pt.
        const fs = Math.min(
          largest.h * 0.7,
          (largest.w * 0.92) / Math.max(1, label.length * 0.62),
          24 * zoom * CSS_PX_PER_PT
        )
        return (
          <g key={m.id}>
            {rects.map((x, k) => (
              <rect key={k} x={x.x} y={x.y} width={x.w} height={x.h} fill={css(options.fill)} />
            ))}
            {label && fs >= 3 && (
              <text
                x={largest.x + largest.w / 2}
                y={largest.y + largest.h / 2}
                fontSize={fs}
                fontFamily="Helvetica, Arial, sans-serif"
                fontWeight="bold"
                textAnchor="middle"
                dominantBaseline="central"
                fill={dark ? 'white' : 'black'}
              >
                {label}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
