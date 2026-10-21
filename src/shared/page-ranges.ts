/**
 * Page ranges as people type them (M5): "1-3, 5, 8-" with 1-based page
 * numbers. "8-" runs to the last page, "-3" from the first; "5-3" counts
 * down; "odd", "even" and "all" (or nothing) are understood too.
 */

export type RangeResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message })

/** Each comma-separated part as its own list of 0-based pages (split by ranges). */
export function parseRangeGroups(text: string, count: number): RangeResult<number[][]> {
  if (count < 1) return fail('The document has no pages.')
  const parts = text
    .split(/[,;]/)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p !== '')
  if (parts.length === 0) return { ok: true, value: [range(0, count - 1)] }
  const groups: number[][] = []
  for (const part of parts) {
    if (part === 'all') groups.push(range(0, count - 1))
    else if (part === 'odd' || part === 'even') {
      const first = part === 'odd' ? 0 : 1
      const pages: number[] = []
      for (let p = first; p < count; p += 2) pages.push(p)
      if (pages.length === 0) return fail(`This document has no ${part} pages.`)
      groups.push(pages)
    } else {
      const m = /^(\d*)\s*(?:(-)\s*(\d*))?$/.exec(part)
      if (!m || (m[1] === '' && m[3] === '') || (m[1] === '' && !m[2]))
        return fail(`“${part}” isn’t a page or a range.`)
      const from = m[1] === '' ? 1 : Number(m[1])
      const to = m[2] ? (m[3] === '' ? count : Number(m[3])) : from
      for (const n of [from, to]) {
        if (n < 1 || n > count)
          return fail(`There is no page ${n}: the document has ${count} ${count === 1 ? 'page' : 'pages'}.`)
      }
      groups.push(range(from - 1, to - 1))
    }
  }
  return { ok: true, value: groups }
}

/** All the pages, in the order typed (a page may repeat). */
export function parseRanges(text: string, count: number): RangeResult<number[]> {
  const r = parseRangeGroups(text, count)
  return r.ok ? { ok: true, value: r.value.flat() } : r
}

/** From a to b inclusive, counting down if b < a. */
function range(a: number, b: number): number[] {
  const step = a <= b ? 1 : -1
  return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + i * step)
}

/** Pages as a short range text: [0,1,2,4] → "1-3, 5". */
export function formatRanges(pages: readonly number[]): string {
  const out: string[] = []
  let i = 0
  while (i < pages.length) {
    const start = pages[i] ?? 0
    let j = i
    while (j + 1 < pages.length && pages[j + 1] === (pages[j] ?? 0) + 1) j++
    const end = pages[j] ?? start
    out.push(end > start ? `${start + 1}-${end + 1}` : `${start + 1}`)
    i = j + 1
  }
  return out.join(', ')
}
