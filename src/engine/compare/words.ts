import type { TextLine } from '@shared/engine-types'
import type { WordSpot } from '@shared/compare/compare'
import { joinLines } from '@shared/text/text'

export interface Word extends WordSpot {
  /** As compared: NFKC, the way search and copy join lines (D-018). */
  readonly text: string
}

/** One quad over characters [from, to) of a line (horizontal or vertical: corners of the end characters). */
function span(line: TextLine, from: number, to: number): number[] {
  const q = line.quads
  const a = from * 8
  const b = (to - 1) * 8
  return [
    q[a] ?? 0,
    q[a + 1] ?? 0,
    q[b + 2] ?? 0,
    q[b + 3] ?? 0,
    q[a + 4] ?? 0,
    q[a + 5] ?? 0,
    q[b + 6] ?? 0,
    q[b + 7] ?? 0
  ]
}

/**
 * A page's words in reading order, split at whitespace, each with a quad per
 * line it covers (a word rejoined across a line-end hyphen has two).
 */
export function pageWords(lines: readonly TextLine[], page: number): Word[] {
  if (lines.length === 0) return []
  const joined = joinLines(lines)
  const out: Word[] = []
  const t = joined.text
  let i = 0
  while (i < t.length) {
    while (i < t.length && /\s/.test(t[i] ?? '')) i++
    if (i >= t.length) break
    const start = i
    while (i < t.length && !/\s/.test(t[i] ?? '')) i++
    const quads: number[][] = []
    let line = -1
    let from = -1
    let last = -1
    const close = (): void => {
      const l = lines[line]
      if (l && from >= 0) quads.push(span(l, from, last + 1))
    }
    for (let k = start; k < i; k++) {
      const li = joined.line[k] ?? -1
      const ch = joined.char[k] ?? -1
      if (li < 0) continue
      if (li !== line) {
        close()
        line = li
        from = ch
      }
      last = ch
    }
    close()
    out.push({ text: t.slice(start, i).normalize('NFKC'), page, quads })
  }
  return out
}
