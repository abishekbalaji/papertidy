import type * as Mupdf from 'mupdf'
import { cleanTitle, type NewBookmark } from '@shared/document/structure'
import { buildModel } from '../export/model'

export interface HeadingOptions {
  /** Pages [from, to), 0-based. */
  readonly from: number
  readonly to: number
  /** Deepest heading level to keep (1–3). */
  readonly depth: 1 | 2 | 3
}

type Building = { b: NewBookmark; children: Building[] }

/**
 * Bookmarks from headings (M16): the export model's headings (sizes clearly
 * above the body text, levels 1–3, M14), nested by level, each pointing at
 * its block's top-left. A level that skips one (1 then 3) nests under the
 * nearest shallower heading. The document title isn't a bookmark.
 */
export function headingBookmarks(
  doc: Mupdf.Document,
  opts: HeadingOptions,
  onPage?: (done: number, total: number) => void
): NewBookmark[] {
  const model = buildModel(doc, { images: false, from: opts.from, to: opts.to, tables: false }, onPage)
  const top: Building[] = []
  const stack: { level: number; node: Building }[] = []
  let page = opts.from
  for (const block of model.blocks) {
    if (block.kind === 'page') page = block.number - 1
    if (block.kind !== 'heading' || block.level > opts.depth) continue
    const title = cleanTitle(block.text)
    if (!title) continue
    const node: Building = {
      b: { title, dest: { page, x: block.left ?? null, y: block.top ?? null } },
      children: []
    }
    while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= block.level) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.node.children.push(node)
    else top.push(node)
    stack.push({ level: block.level, node })
  }
  const done = (n: Building): NewBookmark =>
    n.children.length ? { ...n.b, children: n.children.map(done), open: true } : n.b
  return top.map(done)
}
