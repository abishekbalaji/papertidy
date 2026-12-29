/**
 * Page labels (M5): how pages are numbered as printed ("i", "ii", "1"…).
 * A range starts at a page and gives the style, a prefix and the first
 * number; it runs until the next range (ISO 32000 12.4.2).
 */

/** D: 1 2 3; r/R: i ii / I II; a/A: a b … z aa …; none: the prefix only. */
export type LabelStyle = 'D' | 'r' | 'R' | 'a' | 'A' | 'none'

export interface LabelRange {
  /** 0-based page where the range starts. */
  readonly start: number
  readonly style: LabelStyle
  readonly prefix: string
  /** The first page's number in the range (1 or more). */
  readonly first: number
}

const ROMAN: readonly [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i']
]

function roman(n: number): string {
  let out = ''
  let v = n
  for (const [k, s] of ROMAN) {
    while (v >= k) {
      out += s
      v -= k
    }
  }
  return out
}

/** a … z, then aa … zz, aaa … (the letter repeats). */
function letters(n: number): string {
  const letter = String.fromCharCode(97 + ((n - 1) % 26))
  return letter.repeat(Math.floor((n - 1) / 26) + 1)
}

export function formatLabel(style: LabelStyle, prefix: string, n: number): string {
  switch (style) {
    case 'D':
      return `${prefix}${n}`
    case 'r':
      return `${prefix}${roman(n)}`
    case 'R':
      return `${prefix}${roman(n).toUpperCase()}`
    case 'a':
      return `${prefix}${letters(n)}`
    case 'A':
      return `${prefix}${letters(n).toUpperCase()}`
    case 'none':
      return prefix
  }
}

/** Every page's label; pages before the first range (or without ranges) are numbered 1, 2, 3. */
export function labelsFor(ranges: readonly LabelRange[], count: number): string[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start)
  const out: string[] = []
  for (let p = 0; p < count; p++) {
    let r: LabelRange | undefined
    for (const x of sorted) if (x.start <= p) r = x
    out.push(r ? formatLabel(r.style, r.prefix, r.first + p - r.start) : String(p + 1))
  }
  return out
}

/** True when the labels are just the page numbers (nothing to show). */
export function plainNumbers(labels: readonly string[]): boolean {
  return labels.every((l, i) => l === String(i + 1))
}

/**
 * The page a typed label or number means: an exact label first, then a
 * label ignoring case, then a page number. -1 if none.
 */
export function pageForInput(text: string, labels: readonly string[], count: number): number {
  const t = text.trim()
  if (!t) return -1
  const exact = labels.indexOf(t)
  if (exact >= 0) return exact
  const lower = t.toLowerCase()
  const loose = labels.findIndex((l) => l.toLowerCase() === lower)
  if (loose >= 0) return loose
  const n = Number(t)
  return Number.isInteger(n) && n >= 1 && n <= count ? n - 1 : -1
}
