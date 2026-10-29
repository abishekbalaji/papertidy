// Document structure (M16): bookmarks, attachments and layers (D-039).

/** A bookmark's place: child indexes from the top of the outline ([] is the outline itself). */
export type OutlinePath = readonly number[]

/** Where a new bookmark goes: a page and a page-space point (null keeps the reader's position). */
export interface BookmarkDest {
  readonly page: number
  readonly x: number | null
  readonly y: number | null
}

export interface NewBookmark {
  readonly title: string
  readonly dest: BookmarkDest
  readonly children?: readonly NewBookmark[]
  /** Shown expanded (when it has children). */
  readonly open?: boolean
}

/** Longest bookmark title Folio writes (longer ones are cut, as Acrobat does). */
export const MAX_TITLE = 500

export function cleanTitle(title: string): string {
  // Line breaks and other control characters don't belong in a title.
  // eslint-disable-next-line no-control-regex -- that's the point
  const t = title.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(t).slice(0, MAX_TITLE).join('')
}

const samePath = (a: OutlinePath, b: OutlinePath): boolean => a.length === b.length && a.every((v, i) => b[i] === v)

/**
 * Where a dragged bookmark lands relative to another: before it, after it
 * (as siblings) or inside it (last child). Returns the parent's path as it
 * is now (the engine finds the parent before taking the item out) and the
 * index among the parent's children without the dragged item, or null when
 * it would land inside itself or not move.
 */
export function dropTarget(
  from: OutlinePath,
  over: OutlinePath,
  where: 'before' | 'after' | 'inside',
  childCount: number
): { parent: OutlinePath; index: number } | null {
  if (from.length <= over.length && from.every((v, i) => over[i] === v)) return null
  const parent = where === 'inside' ? over : over.slice(0, -1)
  let index = where === 'inside' ? childCount : (over[over.length - 1] ?? 0) + (where === 'after' ? 1 : 0)
  const fromIndex = from[from.length - 1] ?? 0
  if (samePath(from.slice(0, -1), parent)) {
    if (index > fromIndex) index--
    if (index === fromIndex) return null
  }
  return { parent, index }
}

/** The moved bookmark's path once `moveBookmark(from, parent, index)` is done (to keep it selected). */
export function pathAfterMove(from: OutlinePath, parent: OutlinePath, index: number): OutlinePath {
  const fromParent = from.slice(0, -1)
  const fromIndex = from[from.length - 1] ?? 0
  const p = [...parent]
  const k = fromParent.length
  // Taking the item out shifts a later sibling the new parent sits under.
  if (k < p.length && fromParent.every((v, i) => p[i] === v) && (p[k] ?? 0) > fromIndex) p[k] = (p[k] ?? 0) - 1
  return [...p, index]
}
