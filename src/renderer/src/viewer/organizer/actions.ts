import { toast } from 'sonner'
import { moveOrder } from '@shared/page-order'
import type { CommandBus } from '../../state/commands'
import { views } from '../view-store'
import { organizer } from '../core/organizer-store'

/**
 * Page operations on the organizer's selection (M5). Each is one command,
 * so one undo step; the selection follows the pages (organizer.pagesMoved).
 */

/** The pages an action applies to: the organizer's selection, or the current page in the viewer. */
export function targetPages(docId: string): number[] {
  if (organizer.isOpen(docId)) return [...organizer.selected(docId)]
  const page = views.get(docId)?.page
  return page === undefined ? [] : [page]
}

const pageCount = (docId: string): number => views.get(docId)?.sizes.length ?? 0

export async function rotatePages(commands: CommandBus, docId: string, delta: 90 | -90): Promise<void> {
  const pages = targetPages(docId)
  if (pages.length > 0) await commands.run(docId, { kind: 'rotatePages', pages, delta })
}

export async function deletePages(commands: CommandBus, docId: string): Promise<void> {
  const pages = targetPages(docId)
  if (pages.length === 0) return
  if (pages.length >= pageCount(docId)) {
    toast.error('Can’t delete every page', { description: 'A document needs at least one page.' })
    return
  }
  const r = await commands.run(docId, { kind: 'deletePages', pages })
  if (r.ok && organizer.isOpen(docId)) {
    // Select the page that took the first deleted one's place.
    const first = Math.min(pages[0] ?? 0, pageCount(docId) - 1)
    organizer.select(docId, [first])
  }
}

export async function duplicatePages(commands: CommandBus, docId: string): Promise<void> {
  const pages = targetPages(docId)
  if (pages.length === 0) return
  const r = await commands.run(docId, { kind: 'duplicatePages', pages })
  // The copies sit right after their pages: select them.
  if (r.ok && organizer.isOpen(docId)) {
    const sorted = [...pages].sort((a, b) => a - b)
    organizer.select(
      docId,
      sorted.map((p, i) => p + i + 1)
    )
  }
}

/** Moves the target pages before page `to` (0..count). Nothing happens if they're already there. */
export async function movePages(commands: CommandBus, docId: string, to: number): Promise<boolean> {
  const pages = targetPages(docId)
  const n = pageCount(docId)
  if (pages.length === 0) return false
  const order = moveOrder(n, pages, to)
  if (order.every((old, i) => old === i)) return false
  const r = await commands.run(docId, { kind: 'movePages', pages, to })
  return r.ok
}

export async function insertBlankPages(
  commands: CommandBus,
  docId: string,
  at: number,
  count: number,
  width: number,
  height: number
): Promise<void> {
  const r = await commands.run(docId, { kind: 'insertBlankPages', at, count, width, height })
  if (!r.ok) return
  const added = Array.from({ length: count }, (_, i) => at + i)
  if (organizer.isOpen(docId)) organizer.select(docId, added)
  else views.jumpTo(docId, at)
}
