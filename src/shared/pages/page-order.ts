/**
 * Page orders (M5). An order lists, for each page after a page operation,
 * the index it had before, or -1 for a page that is new (inserted, copied).
 * The viewer uses it to move what it knows about each page instead of
 * re-rendering everything.
 */

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)

/** Moves `pages` (any order) so they sit, in document order, before page `to` (0..n; n = the end). */
export function moveOrder(n: number, pages: readonly number[], to: number): number[] {
  const moving = new Set(pages)
  const picked = range(n).filter((i) => moving.has(i))
  const rest = range(n).filter((i) => !moving.has(i))
  const at = rest.filter((i) => i < to).length
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)]
}

export function deleteOrder(n: number, pages: readonly number[]): number[] {
  const gone = new Set(pages)
  return range(n).filter((i) => !gone.has(i))
}

/** Each copy goes right after its page. */
export function duplicateOrder(n: number, pages: readonly number[]): number[] {
  const copied = new Set(pages)
  return range(n).flatMap((i) => (copied.has(i) ? [i, -1] : [i]))
}

/** `count` new pages before page `at` (0..n). */
export function insertOrder(n: number, at: number, count: number): number[] {
  return [...range(at), ...Array<number>(count).fill(-1), ...range(n - at).map((i) => i + at)]
}

/**
 * The order that undoes `order`: for each page as it was before (`before`
 * pages), its index after the operation, or -1 if the operation removed it.
 */
export function invertOrder(order: readonly number[], before: number): number[] {
  const inv = Array<number>(before).fill(-1)
  order.forEach((old, i) => {
    if (old >= 0 && old < before && inv[old] === -1) inv[old] = i
  })
  return inv
}

/** Where page `old` went (its first copy), or -1 if it was removed. */
export function newIndexOf(order: readonly number[], old: number): number {
  return order.indexOf(old)
}

/** True when some of the `before` pages are not in the order any more. */
export function removesPages(order: readonly number[], before: number): boolean {
  return new Set(order.filter((i) => i >= 0 && i < before)).size < before
}

/** True when the order only moves pages (no page added or removed). */
export function isPermutation(order: readonly number[], before: number): boolean {
  if (order.length !== before) return false
  const seen = new Set(order)
  return seen.size === before && order.every((i) => i >= 0 && i < before)
}
