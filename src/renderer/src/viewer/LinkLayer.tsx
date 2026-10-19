import { useEffect, useState } from 'react'
import type { PageLink, PageSize, ViewRotation } from '@shared/engine-types'
import { pageRectToPixels } from '@shared/geometry'
import { CSS_PX_PER_PT } from './core/layout'
import { activateTarget, describeTarget, pageLinks } from './links'
import type { RenderService } from './render-service'

/** Clickable link areas over one page, positioned from page space with the shared geometry. */
export function LinkLayer({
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
  const [links, setLinks] = useState<readonly PageLink[]>([])
  useEffect(() => {
    let live = true
    void pageLinks(render, docId, page).then((l) => {
      if (live) setLinks(l)
    })
    return () => {
      live = false
    }
  }, [render, docId, page])

  if (links.length === 0) return null
  const view = { pageBounds: [0, 0, size.width, size.height] as const, scale: zoom * CSS_PX_PER_PT, rotation }
  return (
    <>
      {links.map((link, i) => {
        const [x0, y0, x1, y1] = pageRectToPixels(link.rect, view)
        const label = describeTarget(link.target)
        return (
          <a
            key={i}
            href="#"
            role="link"
            data-testid="pdf-link"
            data-target={link.target.kind}
            aria-label={label}
            title={label}
            className="absolute cursor-pointer rounded-sm hover:bg-sky-500/15 focus-visible:outline-2 focus-visible:outline-ring"
            style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }}
            onClick={(e) => {
              e.preventDefault()
              activateTarget(docId, link.target)
            }}
          />
        )
      })}
    </>
  )
}
