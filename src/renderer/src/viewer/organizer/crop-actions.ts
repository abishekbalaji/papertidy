import * as Comlink from 'comlink'
import { toast } from 'sonner'
import type { EngineResult } from '@shared/engine-types'
import type { EngineHost } from '../../engine-host/engine-host'
import type { CommandBus } from '../../state/commands'
import type { DocumentController } from '../../state/documents'
import { withProgress } from '../../state/progress'
import { views } from '../view-store'

export type Rect = readonly [number, number, number, number]

/** Margins in points, as the page is shown. */
export interface Margins {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** Each page's crop box for these margins, or the first page they don't fit. */
export function marginBoxes(
  docId: string,
  pages: readonly number[],
  m: Margins
): { ok: true; boxes: { page: number; rect: Rect }[] } | { ok: false; page: number } {
  const sizes = views.get(docId)?.sizes ?? []
  const boxes: { page: number; rect: Rect }[] = []
  for (const page of pages) {
    const s = sizes[page]
    if (!s) return { ok: false, page }
    const rect: Rect = [m.left, m.top, s.width - m.right, s.height - m.bottom]
    if (rect[2] - rect[0] < 3 || rect[3] - rect[1] < 3) return { ok: false, page }
    boxes.push({ page, rect })
  }
  return { ok: true, boxes }
}

export async function cropToMargins(
  commands: CommandBus,
  docId: string,
  pages: readonly number[],
  m: Margins
): Promise<boolean> {
  const r = marginBoxes(docId, pages, m)
  if (!r.ok) {
    toast.error('Couldn’t crop', { description: `The margins leave nothing of page ${r.page + 1}.` })
    return false
  }
  return (await commands.run(docId, { kind: 'cropPages', boxes: r.boxes })).ok
}

export async function removeCrop(
  commands: CommandBus,
  docId: string,
  pages: readonly number[]
): Promise<void> {
  await commands.run(docId, { kind: 'cropPages', boxes: pages.map((page) => ({ page, rect: null })) })
}

/** Remove white margins: crop each page to its visible content plus `padding` (points). Blank pages stay. */
export async function cropToContent(
  host: EngineHost,
  docs: DocumentController,
  commands: CommandBus,
  docId: string,
  pages: readonly number[],
  padding: number
): Promise<void> {
  const r = await withProgress('Finding the margins…', async (signal, report) => {
    const now = await host.currentBytes(docId)
    if (!now.ok) return now
    const bytes = now.value.buffer as ArrayBuffer
    const progress = Comlink.proxy((done: number) => {
      report(`Finding the margins… ${Math.round((done / Math.max(1, pages.length)) * 100)}%`)
    })
    return host.runJob(
      (api): Promise<EngineResult<(Rect | null)[]>> =>
        api.contentBounds(Comlink.transfer(bytes, [bytes]), docs.passwordOf(docId), pages, progress),
      signal
    )
  })
  if (!r.ok) {
    if (r.error.code === 'CANCELLED') toast.message('Cancelled. Nothing was cropped.')
    else toast.error('Couldn’t find the margins', { description: r.error.message })
    return
  }
  const sizes = views.get(docId)?.sizes ?? []
  const boxes: { page: number; rect: Rect }[] = []
  r.value.forEach((content, i) => {
    const page = pages[i]
    const s = page === undefined ? undefined : sizes[page]
    if (!content || page === undefined || !s) return
    const [x0, y0, x1, y1] = content
    const rect: Rect = [
      Math.max(0, x0 - padding),
      Math.max(0, y0 - padding),
      Math.min(s.width, x1 + padding),
      Math.min(s.height, y1 + padding)
    ]
    // Already as tight as it gets: leave the page alone.
    if (rect[0] < 0.5 && rect[1] < 0.5 && s.width - rect[2] < 0.5 && s.height - rect[3] < 0.5) return
    boxes.push({ page, rect })
  })
  if (boxes.length === 0) {
    toast.message('There were no white margins to remove.')
    return
  }
  await commands.run(docId, { kind: 'cropPages', boxes })
}
