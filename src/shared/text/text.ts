import type { TextLine } from '../engine-types'

/**
 * Pure text logic shared by the renderer (selection, copy) and the engine
 * (search, export). All positions are MuPDF page space.
 *
 * Quads are MuPDF's [ul.x, ul.y, ur.x, ur.y, ll.x, ll.y, lr.x, lr.y]: the
 * upper-left → upper-right edge runs along the text direction, so rotated
 * text needs no special casing.
 */

/** A caret position: before character `char` of line `line` on `page` (char may equal the line length). */
export interface TextPos {
  readonly page: number
  readonly line: number
  readonly char: number
}

export function comparePos(a: TextPos, b: TextPos): number {
  return a.page - b.page || a.line - b.line || a.char - b.char
}

export function orderRange(a: TextPos, b: TextPos): [TextPos, TextPos] {
  return comparePos(a, b) <= 0 ? [a, b] : [b, a]
}

type P = readonly [number, number]

function quadAt(line: TextLine, i: number): [P, P, P, P] {
  const q = line.quads
  const o = i * 8
  return [
    [q[o] ?? 0, q[o + 1] ?? 0],
    [q[o + 2] ?? 0, q[o + 3] ?? 0],
    [q[o + 4] ?? 0, q[o + 5] ?? 0],
    [q[o + 6] ?? 0, q[o + 7] ?? 0]
  ]
}

/**
 * Coordinates of point p in the parallelogram spanned by origin + u (along
 * the text) and origin + v (down the glyph): (a, b) in [0,1]² means inside.
 */
function param(p: P, origin: P, u: P, v: P): [number, number] {
  const det = u[0] * v[1] - u[1] * v[0]
  if (Math.abs(det) < 1e-9) return [Number.NaN, Number.NaN]
  const dx = p[0] - origin[0]
  const dy = p[1] - origin[1]
  return [(dx * v[1] - dy * v[0]) / det, (u[0] * dy - u[1] * dx) / det]
}

/** Distance (in the param space scaled to points) outside [0,1]; 0 if inside. */
function outside(t: number, len: number): number {
  return t < 0 ? -t * len : t > 1 ? (t - 1) * len : 0
}

export interface Hit {
  readonly line: number
  readonly char: number
  /** 0 when the point is on the line's text; otherwise its distance in points. */
  readonly distance: number
}

/**
 * The caret nearest to a point: the line whose text box is closest, then
 * the gap between characters along the line's direction. Returns null for a
 * page without text or when nothing is within `maxDistance` points.
 */
export function hitTest(lines: readonly TextLine[], p: P, maxDistance = Infinity): Hit | null {
  let best: Hit | null = null
  lines.forEach((line, li) => {
    const n = line.text.length
    if (n === 0) return
    const [ul] = quadAt(line, 0)
    const [, ur] = quadAt(line, n - 1)
    const [, , ll] = quadAt(line, 0)
    const u: P = [ur[0] - ul[0], ur[1] - ul[1]]
    const v: P = [ll[0] - ul[0], ll[1] - ul[1]]
    const [a, b] = param(p, ul, u, v)
    if (Number.isNaN(a)) return
    const ulen = Math.hypot(u[0], u[1])
    const vlen = Math.hypot(v[0], v[1])
    // Vertical distance dominates: between lines, pick the closer line.
    const distance = Math.hypot(outside(a, ulen) * 0.25, outside(b, vlen))
    if (distance > maxDistance || (best && distance >= best.distance)) return
    // Caret: the first character whose centre (along the line) is past the point.
    const along = a * ulen
    let char = n
    for (let i = 0; i < n; i++) {
      const [qul, qur] = quadAt(line, i)
      const [ca] = param([(qul[0] + qur[0]) / 2, (qul[1] + qur[1]) / 2], ul, u, v)
      if (ca * ulen > along) {
        char = i
        break
      }
    }
    best = { line: li, char, distance }
  })
  return best
}

const WORD = /[\p{L}\p{N}_'’-]/u

/** The word around a character (letters, digits, apostrophes, hyphens), or just that character. */
export function wordRange(text: string, char: number): [number, number] {
  const c = Math.min(Math.max(0, char), text.length - 1)
  if (c < 0 || !WORD.test(text[c] ?? '')) return [Math.max(0, c), Math.max(0, c) + 1]
  let s = c
  let e = c + 1
  while (s > 0 && WORD.test(text[s - 1] ?? '')) s--
  while (e < text.length && WORD.test(text[e] ?? '')) e++
  return [s, e]
}

export const LIGATURES: Readonly<Record<string, string>> = {
  ﬀ: 'ff',
  ﬁ: 'fi',
  ﬂ: 'fl',
  ﬃ: 'ffi',
  ﬄ: 'ffl',
  ﬅ: 'st',
  ﬆ: 'st'
}
const HYPHENS = new Set(['-', '­', '‐'])

export interface Joined {
  readonly text: string
  /** For each UTF-16 unit of `text`: the source (line, char), or -1 for inserted separators. */
  readonly line: Int32Array
  readonly char: Int32Array
}

/**
 * Joins (parts of) a page's lines into running text, the way copy and search
 * see it:
 * - lines end with "\n" (trailing spaces trimmed);
 * - a line ending in a hyphen followed by a line starting with a lowercase
 *   letter is rejoined without the hyphen ("exam-" + "ple" → "example");
 *   a soft hyphen at a line end is always dropped;
 * - leftover ligature characters (ﬁ, ﬂ, …) are decomposed.
 * `from`/`to` select a character range: [from, to) as (line, char) pairs.
 */
export function joinLines(
  lines: readonly TextLine[],
  from: { line: number; char: number } = { line: 0, char: 0 },
  to: { line: number; char: number } = { line: lines.length - 1, char: Infinity }
): Joined {
  let text = ''
  const lineMap: number[] = []
  const charMap: number[] = []
  const push = (s: string, l: number, c: number): void => {
    text += s
    for (let k = 0; k < s.length; k++) {
      lineMap.push(l)
      charMap.push(c)
    }
  }
  for (let li = from.line; li <= to.line && li < lines.length; li++) {
    const line = lines[li]
    if (!line) continue
    const start = li === from.line ? from.char : 0
    const endRaw = li === to.line ? Math.min(to.char, line.text.length) : line.text.length
    const reachesEnd = endRaw >= line.text.length
    let end = endRaw
    if (reachesEnd) while (end > start && /\s/.test(line.text[end - 1] ?? '')) end--
    if (end <= start && !reachesEnd) continue

    const next = lines[li + 1]
    const nextFirst = next?.text.trimStart()[0] ?? ''
    const last = line.text[end - 1] ?? ''
    const continues = li < to.line && next !== undefined
    const softJoin = reachesEnd && continues && last === '­'
    const hyphenJoin = reachesEnd && continues && HYPHENS.has(last) && /\p{Ll}/u.test(nextFirst)
    const bodyEnd = softJoin || hyphenJoin ? end - 1 : end

    for (let c = start; c < bodyEnd; c++) {
      const ch = line.text[c] ?? ''
      push(LIGATURES[ch] ?? ch, li, c)
    }
    if (li < to.line && !softJoin && !hyphenJoin) push('\n', -1, -1)
  }
  return { text, line: Int32Array.from(lineMap), char: Int32Array.from(charMap) }
}

/** Selected text across pages; pages are separated by a blank line. */
export function selectionText(
  pages: readonly { page: number; lines: readonly TextLine[] }[],
  start: TextPos,
  end: TextPos
): string {
  const parts: string[] = []
  for (const { page, lines } of pages) {
    if (page < start.page || page > end.page || lines.length === 0) continue
    const from = page === start.page ? { line: start.line, char: start.char } : { line: 0, char: 0 }
    const to =
      page === end.page ? { line: end.line, char: end.char } : { line: lines.length - 1, char: Infinity }
    const t = joinLines(lines, from, to).text.replace(/\n+$/, '')
    if (t.length > 0) parts.push(t)
  }
  return parts.join('\n\n')
}

/** Lower-cases one UTF-16 unit at a time so offsets stay aligned with the source. */
export function foldCase(s: string): string {
  let out = ''
  for (const ch of s) {
    const low = ch.toLowerCase()
    out += low.length === ch.length ? low : ch
  }
  return out
}

const WORD_CHAR = /[\p{L}\p{N}_]/u

/**
 * Non-overlapping matches of `query` in `text` as [start, end) offsets.
 * Whitespace in the query matches any run of whitespace (including line
 * breaks) in the text.
 */
export function findMatches(
  text: string,
  query: string,
  opts: { caseSensitive?: boolean; wholeWord?: boolean } = {}
): [number, number][] {
  const q = query.trim()
  if (q.length === 0) return []
  const hay = opts.caseSensitive === true ? text : foldCase(text)
  const needle = opts.caseSensitive === true ? q : foldCase(q)
  const pattern = needle
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+')
  const re = new RegExp(pattern, 'gu')
  const out: [number, number][] = []
  for (let m = re.exec(hay); m !== null; m = re.exec(hay)) {
    const s = m.index
    const e = s + m[0].length
    if (m[0].length === 0) {
      re.lastIndex++
      continue
    }
    if (opts.wholeWord === true && (WORD_CHAR.test(hay[s - 1] ?? '') || WORD_CHAR.test(hay[e] ?? '')))
      continue
    out.push([s, e])
  }
  return out
}

export interface TextHitShape {
  readonly start: { readonly line: number; readonly char: number }
  readonly end: { readonly line: number; readonly char: number }
  /** One quad (8 numbers, page space) per line the match touches. */
  readonly quads: readonly (readonly number[])[]
  readonly snippet: { readonly before: string; readonly match: string; readonly after: string }
}

const SNIPPET_CONTEXT = 40

function clip(s: string, fromEnd: boolean): string {
  const flat = s.replace(/\s+/g, ' ')
  if (flat.length <= SNIPPET_CONTEXT) return flat
  return fromEnd ? '…' + flat.slice(flat.length - SNIPPET_CONTEXT) : flat.slice(0, SNIPPET_CONTEXT) + '…'
}

/** All matches on one page, with highlight quads, selection range and context. */
export function searchPage(
  lines: readonly TextLine[],
  query: string,
  opts: { caseSensitive?: boolean; wholeWord?: boolean } = {}
): TextHitShape[] {
  const joined = joinLines(lines)
  const hits: TextHitShape[] = []
  for (const [s, e] of findMatches(joined.text, query, opts)) {
    // Source characters of the match, grouped by line (separators map to -1).
    const byLine = new Map<number, [number, number]>()
    for (let k = s; k < e; k++) {
      const l = joined.line[k] ?? -1
      const c = joined.char[k] ?? -1
      if (l < 0) continue
      const r = byLine.get(l)
      if (r) r[1] = Math.max(r[1], c)
      else byLine.set(l, [c, c])
    }
    const entries = [...byLine.entries()].sort((a, b) => a[0] - b[0])
    const first = entries[0]
    const last = entries.at(-1)
    if (!first || !last) continue
    const quads = entries.map(([l, [c0, c1]]) => {
      const q = lines[l]?.quads ?? []
      const a = c0 * 8
      const b = c1 * 8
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
    })
    hits.push({
      start: { line: first[0], char: first[1][0] },
      end: { line: last[0], char: last[1][1] + 1 },
      quads,
      snippet: {
        before: clip(joined.text.slice(Math.max(0, s - SNIPPET_CONTEXT * 2), s), true),
        match: joined.text.slice(s, e).replace(/\s+/g, ' '),
        after: clip(joined.text.slice(e, e + SNIPPET_CONTEXT * 2), false)
      }
    })
  }
  return hits
}
