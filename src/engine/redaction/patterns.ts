import type { TextLine } from '../../shared/engine-types'
import {
  MAX_HITS,
  passesCheck,
  type PatternHit,
  type PatternSpec
} from '../../shared/redaction/redact-patterns'

/**
 * Search & Redact (M10): regular expressions over the page text model the
 * viewer copies and searches (D-018), one line at a time. A hit's quads
 * come from its characters', so a mark covers exactly what was found.
 */

const CONTEXT = 30

export interface CompiledPattern {
  readonly re: RegExp
  readonly check: PatternSpec['check']
}

/** Compiles patterns for searching; throws with the pattern's index if one is invalid. */
export function compilePatterns(specs: readonly PatternSpec[]): CompiledPattern[] {
  return specs.map((s, i) => {
    try {
      const flags = s.flags.includes('g') ? s.flags : `${s.flags}g`
      return { re: new RegExp(s.source, flags), check: s.check }
    } catch {
      throw new Error(`BAD_PATTERN:${i}`)
    }
  })
}

/** The quad of characters [from, to) of a line: the first one's left edge to the last one's right edge. */
function spanQuad(quads: readonly number[], from: number, to: number): number[] {
  const a = from * 8
  const b = (to - 1) * 8
  return [
    quads[a] ?? 0,
    quads[a + 1] ?? 0,
    quads[b + 2] ?? 0,
    quads[b + 3] ?? 0,
    quads[a + 4] ?? 0,
    quads[a + 5] ?? 0,
    quads[b + 6] ?? 0,
    quads[b + 7] ?? 0
  ]
}

/** Every match of every pattern on a page's lines, added to `out` (up to MAX_HITS). */
export function findInLines(
  lines: readonly TextLine[],
  page: number,
  patterns: readonly CompiledPattern[],
  out: PatternHit[]
): void {
  for (const line of lines) {
    patterns.forEach((p, index) => {
      p.re.lastIndex = 0
      for (let m = p.re.exec(line.text); m; m = p.re.exec(line.text)) {
        if (m[0].length === 0) {
          p.re.lastIndex++
          continue
        }
        if (out.length >= MAX_HITS) return
        const text = m[0]
        if (!passesCheck(text, p.check)) continue
        // Leading and trailing spaces aren't marked.
        let from = m.index
        let to = m.index + text.length
        while (from < to && /\s/.test(line.text[from] ?? '')) from++
        while (to > from && /\s/.test(line.text[to - 1] ?? '')) to--
        if (to <= from) continue
        out.push({
          page,
          pattern: index,
          text: line.text.slice(from, to),
          quads: [spanQuad(line.quads, from, to)],
          before: line.text.slice(Math.max(0, from - CONTEXT), from),
          after: line.text.slice(to, to + CONTEXT)
        })
      }
    })
  }
}

/** Overlapping hits on the same line (two patterns finding the same text) are kept once, the earliest pattern's. */
export function dedupeHits(hits: readonly PatternHit[]): PatternHit[] {
  const seen = new Set<string>()
  const out: PatternHit[] = []
  for (const h of hits) {
    const q = h.quads[0] ?? []
    const key = `${h.page}:${q.map((v) => Math.round(v)).join(',')}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(h)
  }
  return out
}
