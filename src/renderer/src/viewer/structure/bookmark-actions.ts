import { create } from 'zustand'
import type { OutlineNode } from '@shared/engine-types'
import { cleanTitle, pathAfterMove, type BookmarkDest, type OutlinePath } from '@shared/document/structure'
import type { CommandBus } from '../../state/commands'
import { customLabels } from '../labels-store'
import type { RenderService } from '../render-service'
import { loadPageText, selectedText, selection } from '../selection/selection'
import { ui } from '../ui-store'
import { views } from '../view-store'
import { viewerLocation } from '../viewer-debug'

/** The bookmark panel's selection and the item being renamed (M16). */
interface BookmarkUi {
  readonly docId: string | null
  readonly selected: OutlinePath | null
  readonly editing: OutlinePath | null
}

export const useBookmarkUi = create<BookmarkUi>(() => ({ docId: null, selected: null, editing: null }))

export const bookmarkUi = {
  select(docId: string, path: OutlinePath | null): void {
    useBookmarkUi.setState({ docId, selected: path, editing: null })
  },
  edit(docId: string, path: OutlinePath | null): void {
    useBookmarkUi.setState({ docId, selected: path ?? useBookmarkUi.getState().selected, editing: path })
  },
  selected(docId: string): OutlinePath | null {
    const s = useBookmarkUi.getState()
    return s.docId === docId ? s.selected : null
  }
}

export const samePath = (a: OutlinePath | null, b: OutlinePath | null): boolean =>
  a !== null && b !== null && a.length === b.length && a.every((v, i) => b[i] === v)

export function nodeAt(outline: readonly OutlineNode[], path: OutlinePath): OutlineNode | null {
  let list = outline
  let node: OutlineNode | null = null
  for (const i of path) {
    node = list[i] ?? null
    if (!node) return null
    list = node.children
  }
  return node
}

/** Where a new bookmark goes: after the selected one, or at the end. */
function insertionPoint(
  docId: string,
  outline: readonly OutlineNode[]
): { parent: OutlinePath; index: number } {
  const sel = bookmarkUi.selected(docId)
  if (sel && nodeAt(outline, sel)) return { parent: sel.slice(0, -1), index: (sel[sel.length - 1] ?? 0) + 1 }
  return { parent: [], index: outline.length }
}

/** The selected text and where it starts, or null when nothing is selected. */
async function fromSelection(
  render: RenderService,
  docId: string
): Promise<{ title: string; dest: BookmarkDest } | null> {
  const range = selection.range(docId)
  if (!range) return null
  const title = cleanTitle((await selectedText(render)) ?? '')
  if (!title) return null
  const [start] = range
  const text = await loadPageText(render, docId, start.page)
  const q = text.lines[start.line]?.quads.slice(start.char * 8, start.char * 8 + 8) ?? []
  return { title, dest: { page: start.page, x: q[0] ?? null, y: q[1] ?? null } }
}

/** The top of the current view (the reader's horizontal position and zoom are kept). */
function fromView(docId: string): { title: string; dest: BookmarkDest } | null {
  const v = views.get(docId)
  if (!v) return null
  const loc = viewerLocation(docId) ?? { page: v.page, fraction: 0 }
  const height = v.sizes[loc.page]?.height ?? 0
  // A turned view has no simple "top" in page space: go to the page.
  const y = v.layout.rotation === 0 ? Math.max(0, Math.round(loc.fraction * height)) : null
  const label = customLabels(docId)?.[loc.page] ?? String(loc.page + 1)
  return { title: `Page ${label}`, dest: { page: loc.page, x: null, y } }
}

/**
 * Add Bookmark (Ctrl+B): named after the selected text and pointing at it,
 * or at the top of the current view, then renamed in place. It goes after
 * the selected bookmark, or at the end.
 */
export async function addBookmarkHere(
  render: RenderService,
  commands: CommandBus,
  docId: string
): Promise<void> {
  const what = (await fromSelection(render, docId)) ?? fromView(docId)
  if (!what) return
  const outline = await render.host.outline(docId)
  if (!outline.ok) return
  const { parent, index } = insertionPoint(docId, outline.value)
  ui.setSidebarTab('outline')
  const r = await commands.run(docId, { kind: 'addBookmark', parent, index, bookmark: what })
  if (!r.ok) return
  const path = [...parent, index]
  // From the view, the title is a stand-in: rename it right away.
  if (selection.range(docId)) bookmarkUi.select(docId, path)
  else bookmarkUi.edit(docId, path)
}

export async function moveBookmark(
  commands: CommandBus,
  docId: string,
  from: OutlinePath,
  parent: OutlinePath,
  index: number
): Promise<void> {
  const r = await commands.run(docId, { kind: 'moveBookmark', from, parent, index })
  if (r.ok) bookmarkUi.select(docId, pathAfterMove(from, parent, index))
}

export async function deleteBookmark(commands: CommandBus, docId: string, path: OutlinePath): Promise<void> {
  const r = await commands.run(docId, { kind: 'deleteBookmarks', paths: [path] })
  if (r.ok) bookmarkUi.select(docId, null)
}

export async function renameBookmark(
  commands: CommandBus,
  docId: string,
  path: OutlinePath,
  title: string,
  was: string
): Promise<void> {
  bookmarkUi.select(docId, path)
  const t = cleanTitle(title)
  if (!t || t === was) return
  await commands.run(docId, { kind: 'renameBookmark', path, title: t })
}
