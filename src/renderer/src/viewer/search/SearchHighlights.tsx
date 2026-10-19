import type { PageSize, ViewRotation } from '@shared/engine-types'
import { pageToPixel, type PageView } from '@shared/geometry'
import { CSS_PX_PER_PT } from '../core/layout'
import { useUi } from '../ui-store'
import { useSearch } from './search'

function polygon(q: readonly number[], view: PageView): string {
  const pts: [number, number][] = [
    [q[0] ?? 0, q[1] ?? 0],
    [q[2] ?? 0, q[3] ?? 0],
    [q[6] ?? 0, q[7] ?? 0],
    [q[4] ?? 0, q[5] ?? 0]
  ]
  return pts
    .map((p) =>
      pageToPixel(p, view)
        .map((v) => v.toFixed(2))
        .join(',')
    )
    .join(' ')
}

/** Highlights search matches on one page; the current match stands out. */
export function SearchHighlights({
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
  // Shown while the find bar or the sidebar's Search tab is up.
  const panel = useUi((u) => u.sidebarOpen && u.sidebarTab === 'search')
  const indices = useSearch((s) => ((s.open || panel) && s.docId === docId ? s.byPage.get(page) : undefined))
  const hits = useSearch((s) => s.hits)
  const current = useSearch((s) => s.current)
  if (!indices || indices.length === 0) return null
  const view: PageView = {
    pageBounds: [0, 0, size.width, size.height],
    scale: zoom * CSS_PX_PER_PT,
    rotation
  }
  return (
    <svg
      data-testid="search-highlights"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden
    >
      {indices.flatMap((i) =>
        (hits[i]?.quads ?? []).map((q, k) => (
          <polygon
            key={`${i}-${k}`}
            points={polygon(q, view)}
            data-current={i === current ? 'true' : undefined}
            className={
              i === current
                ? 'fill-orange-500/55 mix-blend-multiply dark:mix-blend-normal'
                : 'fill-yellow-300/50 mix-blend-multiply dark:mix-blend-normal'
            }
          />
        ))
      )}
    </svg>
  )
}
