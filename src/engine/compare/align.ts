import { MOVED_SIMILARITY, PAIR_SIMILARITY, type PageRow } from '@shared/compare/compare'

/**
 * Page alignment by similarity (D-038). Each page has a fingerprint: a
 * MinHash of its 3-word runs when it has text, or a 16 × 16 grey thumbnail
 * when it hasn't. Pages pair up in order to maximise the total similarity
 * (pairs under PAIR_SIMILARITY aren't allowed); what's left over is deleted
 * or inserted, and a deleted and an inserted page that are near-identical
 * are one moved page.
 */

const K = 64
export const THUMB = 16

export interface PagePrint {
  /** K minimum hashes, or null for a page with fewer than 3 words. */
  readonly hashes: Uint32Array | null
  /** THUMB × THUMB grey values, for pages without text (and those compared with one). */
  readonly thumb: Uint8Array | null
}

function fnv(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** The k-th hash function: a murmur3 finaliser over the shingle hash and a seed. */
function mix(h: number, k: number): number {
  let x = (h ^ Math.imul(k + 1, 0x9e3779b9)) >>> 0
  x ^= x >>> 16
  x = Math.imul(x, 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return x >>> 0
}

export function textHashes(words: readonly string[]): Uint32Array | null {
  if (words.length < 3) return null
  const mins = new Uint32Array(K).fill(0xffffffff)
  for (let i = 0; i + 2 < words.length; i++) {
    const h = fnv(`${words[i] ?? ''}\u0000${words[i + 1] ?? ''}\u0000${words[i + 2] ?? ''}`)
    for (let k = 0; k < K; k++) {
      const v = mix(h, k)
      if (v < (mins[k] ?? 0)) mins[k] = v
    }
  }
  return mins
}

/** Similarity 0–1 of two pages. */
export function similarity(a: PagePrint, b: PagePrint): number {
  if (a.hashes && b.hashes) {
    let same = 0
    for (let k = 0; k < K; k++) if (a.hashes[k] === b.hashes[k]) same++
    return same / K
  }
  if (a.thumb && b.thumb) {
    let sum = 0
    for (let i = 0; i < a.thumb.length; i++) sum += Math.abs((a.thumb[i] ?? 0) - (b.thumb[i] ?? 0))
    // A mean difference of 32 grey levels or more is "not the same page".
    return Math.max(0, 1 - sum / a.thumb.length / 32)
  }
  return 0
}

/** Above this many cells the DP keeps to a band around the diagonal. */
const FULL_DP_CELLS = 16_000_000

export function alignPages(
  a: readonly PagePrint[],
  b: readonly PagePrint[],
  onRow?: (done: number, total: number) => void
): PageRow[] {
  const n = a.length
  const m = b.length
  const band = n * m <= FULL_DP_CELLS ? Math.max(n, m) : Math.abs(n - m) + 500
  const width = 2 * band + 1
  // score[i][j] for j in the band around i * m / n; dir: 0 diagonal (pair), 1 up (skip old), 2 left (skip new).
  const dir = new Uint8Array((n + 1) * width)
  const sim = new Float32Array((n + 1) * width)
  let prev = new Float64Array(m + 1)
  let cur = new Float64Array(m + 1)
  const centre = (i: number): number => (n === 0 ? 0 : Math.round((i * m) / n))
  const lo = (i: number): number => Math.max(0, centre(i) - band)
  const hi = (i: number): number => Math.min(m, centre(i) + band)
  const at = (i: number, j: number): number => i * width + (j - centre(i) + band)
  for (let j = 0; j <= m; j++) {
    prev[j] = 0
    if (j >= lo(0) && j <= hi(0)) dir[at(0, j)] = 2
  }
  for (let i = 1; i <= n; i++) {
    const pa = a[i - 1]
    for (let j = 0; j <= m; j++) cur[j] = 0
    for (let j = lo(i); j <= hi(i); j++) {
      let best = prev[j] ?? 0
      let d = 1
      if (j > 0 && (cur[j - 1] ?? 0) > best) {
        best = cur[j - 1] ?? 0
        d = 2
      }
      const pb = b[j - 1]
      if (j > 0 && pa && pb) {
        const s = similarity(pa, pb)
        if (s >= PAIR_SIMILARITY && (prev[j - 1] ?? 0) + s > best) {
          best = (prev[j - 1] ?? 0) + s
          d = 0
          sim[at(i, j)] = s
        }
      }
      cur[j] = best
      dir[at(i, j)] = d
    }
    ;[prev, cur] = [cur, prev]
    onRow?.(i, n)
  }
  // Walk back to the pairs.
  const pairs: { a: number; b: number; s: number }[] = []
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const inBand = j >= lo(i) && j <= hi(i)
    const d = i === 0 ? 2 : j === 0 || !inBand ? 1 : (dir[at(i, j)] ?? 1)
    if (d === 0) {
      pairs.push({ a: i - 1, b: j - 1, s: sim[at(i, j)] ?? 0 })
      i--
      j--
    } else if (d === 1) i--
    else j--
  }
  pairs.reverse()

  // Moved pages: the leftovers that are near-identical, best first.
  const pairedA = new Set(pairs.map((p) => p.a))
  const pairedB = new Set(pairs.map((p) => p.b))
  const freeA = a.map((_, k) => k).filter((k) => !pairedA.has(k))
  const freeB = b.map((_, k) => k).filter((k) => !pairedB.has(k))
  const candidates: { a: number; b: number; s: number }[] = []
  for (const x of freeA)
    for (const y of freeB) {
      const pa = a[x]
      const pb = b[y]
      const s = pa && pb ? similarity(pa, pb) : 0
      if (s >= MOVED_SIMILARITY) candidates.push({ a: x, b: y, s })
    }
  candidates.sort((p, q) => q.s - p.s || p.b - q.b)
  const movedA = new Map<number, { b: number; s: number }>()
  const movedB = new Map<number, { a: number; s: number }>()
  for (const c of candidates) {
    if (movedA.has(c.a) || movedB.has(c.b)) continue
    movedA.set(c.a, { b: c.b, s: c.s })
    movedB.set(c.b, { a: c.a, s: c.s })
  }

  // Rows in display order: the new document's order, deleted pages where they were.
  const rows: PageRow[] = []
  let ai = 0
  let bi = 0
  const flush = (aEnd: number, bEnd: number): void => {
    for (; ai < aEnd; ai++) if (!movedA.has(ai)) rows.push({ kind: 'deleted', a: ai })
    for (; bi < bEnd; bi++) {
      const mv = movedB.get(bi)
      rows.push(mv ? { kind: 'moved', a: mv.a, b: bi, similarity: mv.s } : { kind: 'inserted', b: bi })
    }
  }
  for (const p of pairs) {
    flush(p.a, p.b)
    rows.push({ kind: 'pair', a: p.a, b: p.b, similarity: p.s })
    ai = p.a + 1
    bi = p.b + 1
  }
  flush(n, m)
  return rows
}
