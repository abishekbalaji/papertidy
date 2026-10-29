/**
 * A token diff (D-038): patience anchors (tokens that occur once on each
 * side, in order) split the input; Myers' O(ND) diff runs between anchors.
 * A stretch whose edit distance passes `cap` is reported as replaced whole,
 * so two very different documents can't stall the job.
 */

export interface Edit {
  readonly kind: 'insert' | 'delete' | 'replace'
  /** Old tokens [a0, a1), new tokens [b0, b1). */
  readonly a0: number
  readonly a1: number
  readonly b0: number
  readonly b1: number
}

type Op = 'equal' | 'insert' | 'delete'
type Run = { op: Op; a: number; b: number; n: number }

export const DEFAULT_CAP = 2000

export function diffTokens(a: readonly string[], b: readonly string[], cap = DEFAULT_CAP): Edit[] {
  const runs: Run[] = []
  const push = (op: Op, ai: number, bi: number, n: number): void => {
    if (n <= 0) return
    const last = runs[runs.length - 1]
    if (
      last?.op === op &&
      last.a + (op === 'insert' ? 0 : last.n) === ai &&
      last.b + (op === 'delete' ? 0 : last.n) === bi
    )
      last.n += n
    else runs.push({ op, a: ai, b: bi, n })
  }
  patience(a, b, 0, a.length, 0, b.length, cap, push)
  return toEdits(runs)
}

function patience(
  a: readonly string[],
  b: readonly string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  cap: number,
  push: (op: Op, ai: number, bi: number, n: number) => void
): void {
  // Common prefix and suffix.
  let s = 0
  while (a0 + s < a1 && b0 + s < b1 && a[a0 + s] === b[b0 + s]) s++
  let e = 0
  while (a1 - e > a0 + s && b1 - e > b0 + s && a[a1 - e - 1] === b[b1 - e - 1]) e++
  push('equal', a0, b0, s)
  const lo = a0 + s
  const hi = a1 - e
  const blo = b0 + s
  const bhi = b1 - e
  if (lo === hi || blo === bhi) {
    push('delete', lo, blo, hi - lo)
    push('insert', hi, blo, bhi - blo)
  } else {
    const anchors = uniqueAnchors(a, b, lo, hi, blo, bhi)
    if (anchors.length === 0) myers(a, b, lo, hi, blo, bhi, cap, push)
    else {
      let pa = lo
      let pb = blo
      for (const [ai, bi] of anchors) {
        patience(a, b, pa, ai, pb, bi, cap, push)
        push('equal', ai, bi, 1)
        pa = ai + 1
        pb = bi + 1
      }
      patience(a, b, pa, hi, pb, bhi, cap, push)
    }
  }
  push('equal', hi, bhi, e)
}

/** Tokens unique on both sides of the stretch, as the longest run in order on both. */
function uniqueAnchors(
  a: readonly string[],
  b: readonly string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number
): [number, number][] {
  const count = new Map<string, { a: number; ai: number; b: number; bi: number }>()
  for (let i = a0; i < a1; i++) {
    const t = a[i] ?? ''
    const c = count.get(t)
    if (c) c.a++
    else count.set(t, { a: 1, ai: i, b: 0, bi: -1 })
  }
  for (let j = b0; j < b1; j++) {
    const c = count.get(b[j] ?? '')
    if (!c) continue
    c.b++
    c.bi = j
  }
  const pairs: [number, number][] = []
  for (const c of count.values()) if (c.a === 1 && c.b === 1) pairs.push([c.ai, c.bi])
  if (pairs.length === 0) return []
  pairs.sort((x, y) => x[0] - y[0])
  // Longest increasing subsequence by new index (patience sorting).
  const tails: number[] = []
  const prev = new Int32Array(pairs.length).fill(-1)
  for (let k = 0; k < pairs.length; k++) {
    const bi = pairs[k]?.[1] ?? 0
    let l = 0
    let h = tails.length
    while (l < h) {
      const m = (l + h) >> 1
      if ((pairs[tails[m] ?? 0]?.[1] ?? 0) < bi) l = m + 1
      else h = m
    }
    if (l > 0) prev[k] = tails[l - 1] ?? -1
    tails[l] = k
  }
  const out: [number, number][] = []
  for (let k = tails[tails.length - 1] ?? -1; k >= 0; k = prev[k] ?? -1) {
    const p = pairs[k]
    if (p) out.push(p)
  }
  return out.reverse()
}

/** Myers' greedy diff of a[a0, a1) and b[b0, b1); past `cap` edits the whole stretch is replaced. */
function myers(
  a: readonly string[],
  b: readonly string[],
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  cap: number,
  push: (op: Op, ai: number, bi: number, n: number) => void
): void {
  const n = a1 - a0
  const m = b1 - b0
  const max = Math.min(n + m, cap)
  const off = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let found = -1
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[off + k - 1] ?? 0) < (v[off + k + 1] ?? 0))
          ? (v[off + k + 1] ?? 0)
          : (v[off + k - 1] ?? 0) + 1
      let y = x - k
      while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
        x++
        y++
      }
      v[off + k] = x
      if (x >= n && y >= m) {
        found = d
        break
      }
    }
  }
  if (found < 0) {
    push('delete', a0, b0, n)
    push('insert', a1, b0, m)
    return
  }
  // Walk back through the trace, collecting the runs in reverse.
  const back: Run[] = []
  let x = n
  let y = m
  for (let d = found; d > 0; d--) {
    const vd = trace[d] ?? v
    const k = x - y
    const down = k === -d || (k !== d && (vd[off + k - 1] ?? 0) < (vd[off + k + 1] ?? 0))
    const pk = down ? k + 1 : k - 1
    const px = vd[off + pk] ?? 0
    const py = px - pk
    const sx = down ? px : px + 1
    const sy = down ? py + 1 : py
    if (x > sx) back.push({ op: 'equal', a: a0 + sx, b: b0 + sy, n: x - sx })
    back.push(
      down ? { op: 'insert', a: a0 + px, b: b0 + py, n: 1 } : { op: 'delete', a: a0 + px, b: b0 + py, n: 1 }
    )
    x = px
    y = py
  }
  if (x > 0) back.push({ op: 'equal', a: a0, b: b0, n: x })
  for (let i = back.length - 1; i >= 0; i--) {
    const r = back[i]
    if (r) push(r.op, r.a, r.b, r.n)
  }
}

/** Runs to edits: a deletion next to an insertion is one replacement. */
function toEdits(runs: readonly Run[]): Edit[] {
  const out: Edit[] = []
  let i = 0
  while (i < runs.length) {
    const r = runs[i]
    if (!r || r.op === 'equal') {
      i++
      continue
    }
    let a0 = r.a
    let b0 = r.b
    let a1 = r.a
    let b1 = r.b
    while (i < runs.length && runs[i]?.op !== 'equal') {
      const x = runs[i]
      if (x?.op === 'delete') {
        a0 = Math.min(a0, x.a)
        a1 = Math.max(a1, x.a + x.n)
        b0 = Math.min(b0, x.b)
        b1 = Math.max(b1, x.b)
      } else if (x) {
        b0 = Math.min(b0, x.b)
        b1 = Math.max(b1, x.b + x.n)
        a0 = Math.min(a0, x.a)
        a1 = Math.max(a1, x.a)
      }
      i++
    }
    out.push({ kind: a1 === a0 ? 'insert' : b1 === b0 ? 'delete' : 'replace', a0, a1, b0, b1 })
  }
  return out
}
