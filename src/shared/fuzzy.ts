/**
 * Fuzzy matching for the command palette (M19): every letter of the query,
 * in order, case-insensitive. Higher is better; null when it doesn't match.
 * Word starts, consecutive letters and an early first match score more, so
 * "rpr" finds "Rotate Page Right" and "save as" finds "Save As…" first.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!q) return 0
  const t = text.toLowerCase()
  const at = t.indexOf(q)
  // A plain substring beats any scattered match; a tighter one ranks higher.
  if (at >= 0)
    return 1000 - at + (at === 0 || /[\s›(/-]/.test(t[at - 1] ?? '') ? 200 : 0) - (t.length - q.length) / 10
  let score = 0
  let ti = 0
  let prev = -2
  for (const ch of q) {
    if (ch === ' ') continue
    let found = -1
    // Prefer the next word start that has this letter, else the next letter.
    for (let k = ti; k < t.length; k++) {
      if (t[k] === ch && (k === 0 || /[\s›(/-]/.test(t[k - 1] ?? ''))) {
        found = k
        break
      }
    }
    if (found < 0 || (prev >= 0 && t.indexOf(ch, ti) >= 0 && t.indexOf(ch, ti) === prev + 1)) {
      found = t.indexOf(ch, ti)
    }
    if (found < 0) return null
    const wordStart = found === 0 || /[\s›(/-]/.test(t[found - 1] ?? '')
    score += wordStart ? 30 : 1
    if (found === prev + 1) score += 15
    prev = found
    ti = found + 1
  }
  return score - Math.min(ti, 50) / 10
}

/** How far a match in an item's own name outranks one that needs its context. */
const NAME_BONUS = 5000

/**
 * `items` matching `query`, best first; ties keep their order. A match in
 * `name` (e.g. a command's label) ranks above one found only in the full
 * `text` (e.g. its menus and label).
 */
export function fuzzyFilter<T>(
  items: readonly T[],
  query: string,
  text: (item: T) => string,
  name?: (item: T) => string
): T[] {
  const score = (item: T): number | null => {
    const own = name ? fuzzyScore(query, name(item)) : null
    return own !== null ? own + NAME_BONUS : fuzzyScore(query, text(item))
  }
  return items
    .map((item, i) => ({ item, i, score: score(item) }))
    .filter((x): x is { item: T; i: number; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((x) => x.item)
}
