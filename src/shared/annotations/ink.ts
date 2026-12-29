import { polylineDistance, type Pt } from './annot-geometry'

/** Ink strokes in page space (M4). */
export type Stroke = readonly Pt[]

const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Ramer–Douglas–Peucker: fewest points within `tol` of the original line. */
export function simplify(points: readonly Pt[], tol: number): Pt[] {
  if (points.length <= 2) return [...points]
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length > 0) {
    const [s, e] = stack.pop() ?? [0, 0]
    const a = points[s]
    const b = points[e]
    if (!a || !b) continue
    let best = -1
    let bestD = tol
    for (let i = s + 1; i < e; i++) {
      const p = points[i]
      if (!p) continue
      const d = polylineDistance(p, [a, b])
      if (d > bestD) {
        bestD = d
        best = i
      }
    }
    if (best >= 0) {
      keep[best] = 1
      stack.push([s, best], [best, e])
    }
  }
  return points.filter((_, i) => keep[i] === 1)
}

/** Chaikin corner cutting: rounds corners while keeping the end points. */
function chaikin(points: readonly Pt[]): Pt[] {
  if (points.length < 3) return [...points]
  const first = points[0]
  const last = points[points.length - 1]
  if (!first || !last) return [...points]
  const out: Pt[] = [first]
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    if (!a || !b) continue
    out.push(
      [0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]],
      [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]
    )
  }
  out.push(last)
  return out
}

/**
 * Smooths a freehand stroke from raw pointer samples: drops jitter closer
 * than `minStep`, averages out tremor, rounds corners, then keeps only as
 * many points as needed (within `tol`). End points stay where they were.
 * All values are page units.
 */
export function smoothStroke(raw: readonly Pt[], minStep = 0.75, tol = 0.25): Pt[] {
  const pts: Pt[] = []
  for (const p of raw) {
    const last = pts[pts.length - 1]
    if (!last || dist(last, p) >= minStep) pts.push(p)
  }
  const end = raw[raw.length - 1]
  const tail = pts[pts.length - 1]
  if (end && tail && tail !== end) pts.push(end)
  if (pts.length < 3) return pts
  // Moving average over neighbours (ends fixed).
  const avg: Pt[] = pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p
    const a = pts[i - 1] ?? p
    const b = pts[i + 1] ?? p
    return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]
  })
  return simplify(chaikin(chaikin(avg)), tol)
}

/** Points along a stroke no further apart than `step` (so erasing can cut between them). */
function densify(stroke: Stroke, step: number): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i < stroke.length; i++) {
    const a = stroke[i]
    if (!a) continue
    out.push(a)
    const b = stroke[i + 1]
    if (!b) continue
    const n = Math.floor(dist(a, b) / step)
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1)
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
  }
  return out
}

/**
 * The ink eraser: removes the parts of strokes within `radius` of the
 * eraser's path, splitting strokes where it crossed them. Pieces shorter
 * than two points disappear.
 */
export function eraseStrokes(
  strokes: readonly Stroke[],
  path: readonly Pt[],
  radius: number
): { strokes: Pt[][]; changed: boolean } {
  const out: Pt[][] = []
  let changed = false
  for (const stroke of strokes) {
    const dense = densify(stroke, Math.max(radius / 2, 0.25))
    let piece: Pt[] = []
    let cut = false
    for (const p of dense) {
      if (polylineDistance(p, path) <= radius) {
        cut = true
        if (piece.length >= 2) out.push(piece)
        piece = []
      } else {
        piece.push(p)
      }
    }
    if (piece.length >= 2) out.push(piece)
    if (cut) changed = true
    else {
      // Untouched: keep the original points, not the densified ones.
      if (piece.length >= 2) out.pop()
      out.push([...stroke])
    }
  }
  return { strokes: changed ? out.map((s) => simplify(s, 0.1)) : out, changed }
}
