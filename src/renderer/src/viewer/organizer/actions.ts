import { toast } from 'sonner'
import { moveOrder } from '@shared/pages/page-order'
import type { CommandBus } from '../../state/commands'
import { views } from '../view-store'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../../engine-host/engine-host'
import { organizer, type PendingSource } from '../core/organizer-store'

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

/**
 * Reads a PDF to take pages from and checks it: its page count, or that it
 * needs a password (the dialog asks). Null after telling the user why not.
 */
async function readSource(
  host: EngineHost,
  docId: string,
  handle: FileHandle,
  at: number | null
): Promise<PendingSource | null> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await window.papertidy.files.read(handle.id))
  } catch (err) {
    toast.error(`Couldn’t read “${handle.name}”`, {
      description: err instanceof Error ? err.message : String(err)
    })
    return null
  }
  const r = await host.probe(docId, bytes)
  if (r.ok) return { name: handle.name, bytes, pageCount: r.value.pageCount, at }
  if (r.error.code === 'PASSWORD_REQUIRED') return { name: handle.name, bytes, pageCount: null, at }
  toast.error(`Can’t insert pages from “${handle.name}”`, { description: r.error.message })
  return null
}

/** Document > Insert Pages from File…: pick a PDF, then the dialog asks which pages and where. */
export async function insertFromFile(host: EngineHost, docId: string): Promise<void> {
  const [handle] = await window.papertidy.files.choosePdfs('Insert Pages from', false)
  if (!handle) return
  const source = await readSource(host, docId, handle, null)
  if (source) organizer.openSourceDialog(docId, source)
}

/**
 * PDFs dropped on the organizer: all their pages go in at the drop
 * position, one file after another. A locked file opens the dialog for its
 * password (and the files after it wait for another drop).
 */
export async function insertDropped(
  host: EngineHost,
  commands: CommandBus,
  docId: string,
  files: readonly File[],
  at: number
): Promise<void> {
  let where = at
  for (const file of files) {
    const handle = await window.papertidy.files.grantDropped(file, true)
    if (!handle) {
      toast.error(`Can’t insert “${file.name}”`, { description: 'Only PDF files can be inserted.' })
      continue
    }
    const source = await readSource(host, docId, handle, where)
    if (!source) continue
    if (source.pageCount === null) {
      organizer.openSourceDialog(docId, source)
      return
    }
    const pages = Array.from({ length: source.pageCount }, (_, i) => i)
    if (await insertSourcePages(commands, docId, source, pages, where)) where += pages.length
  }
}

/** Runs the insert; selects the new pages in the organizer, or shows the first in the viewer. */
export async function insertSourcePages(
  commands: CommandBus,
  docId: string,
  source: PendingSource,
  pages: readonly number[],
  at: number,
  password?: string
): Promise<boolean> {
  const r = await commands.run(docId, {
    kind: 'insertPagesFrom',
    at,
    source: source.bytes,
    pages,
    ...(password ? { password } : {})
  })
  if (!r.ok) return false
  const added = Array.from({ length: pages.length }, (_, i) => at + i)
  if (organizer.isOpen(docId)) organizer.select(docId, added)
  else views.jumpTo(docId, at)
  toast.success(`Inserted ${pages.length === 1 ? '1 page' : `${pages.length} pages`} from ${source.name}`)
  return true
}
