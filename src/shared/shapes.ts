/** Page-space geometry for drawing shapes (M4). */

export type P = readonly [number, number]
export type Box = readonly [number, number, number, number]

/** The box spanned by a drag from `a` to `b`; with `square`, its shorter side grows to match (Shift). */
export function dragBox(a: P, b: P, square = false): Box {
  let dx = b[0] - a[0]
  let dy = b[1] - a[1]
  if (square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * side
    dy = Math.sign(dy || 1) * side
  }
  const x0 = Math.min(a[0], a[0] + dx)
  const y0 = Math.min(a[1], a[1] + dy)
  return [x0, y0, x0 + Math.abs(dx), y0 + Math.abs(dy)]
}

/** The end point of a line from `a` towards `b`, snapped to the nearest 45° (Shift). */
export function snap45(a: P, b: P): P {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len === 0) return b
  const step = Math.PI / 4
  const angle = Math.round(Math.atan2(dy, dx) / step) * step
  const r = (v: number): number => Math.round(v * 1e6) / 1e6
  return [r(a[0] + Math.cos(angle) * len), r(a[1] + Math.sin(angle) * len)]
}

/** Too small to be meant: a click, not a drag (in page units). */
export function tooSmall(box: Box, min: number): boolean {
  return box[2] - box[0] < min && box[3] - box[1] < min
}

/**
 * Polyline / polygon drawing: a click closes the shape when it lands on the
 * first vertex (within `close` page units) and there are 3+ vertices.
 */
export function closesPolygon(vertices: readonly P[], p: P, close: number): boolean {
  const first = vertices[0]
  return vertices.length >= 3 && first !== undefined && Math.hypot(p[0] - first[0], p[1] - first[1]) <= close
}

/** Drops consecutive duplicate vertices (a double-click adds the last point twice). */
export function dedupeVertices(vertices: readonly P[], eps: number): P[] {
  const out: P[] = []
  for (const v of vertices) {
    const last = out[out.length - 1]
    if (!last || Math.hypot(v[0] - last[0], v[1] - last[1]) > eps) out.push(v)
  }
  return out
}
