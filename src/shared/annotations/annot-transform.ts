/** Page-space transforms for moving and resizing annotations (M4). */

export type Pt2 = readonly [number, number]
export type Rect4 = readonly [number, number, number, number]

/** Resize handles: corners and edge midpoints, by compass direction. */
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/** Where a handle sits on a box (page space, y down). */
export function handlePoint(box: Rect4, h: Handle): Pt2 {
  const [x0, y0, x1, y1] = box
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const x = h.includes('w') ? x0 : h.includes('e') ? x1 : cx
  const y = h.includes('n') ? y0 : h.includes('s') ? y1 : cy
  return [x, y]
}

/**
 * The box after dragging handle `h` to `p`. The opposite side stays put;
 * the box never shrinks below `min`; with `keepAspect` (Shift, or stamps)
 * a corner keeps the box's proportions.
 */
export function resizeBox(box: Rect4, h: Handle, p: Pt2, keepAspect: boolean, min: number): Rect4 {
  let [x0, y0, x1, y1] = box
  if (h.includes('w')) x0 = Math.min(p[0], x1 - min)
  if (h.includes('e')) x1 = Math.max(p[0], x0 + min)
  if (h.includes('n')) y0 = Math.min(p[1], y1 - min)
  if (h.includes('s')) y1 = Math.max(p[1], y0 + min)
  const corner = h.length === 2
  if (keepAspect && corner) {
    const w0 = box[2] - box[0]
    const h0 = box[3] - box[1]
    if (w0 > 0 && h0 > 0) {
      const scale = Math.max((x1 - x0) / w0, (y1 - y0) / h0)
      const w = w0 * scale
      const hh = h0 * scale
      if (h.includes('w')) x0 = x1 - w
      else x1 = x0 + w
      if (h.includes('n')) y0 = y1 - hh
      else y1 = y0 + hh
    }
  }
  return [x0, y0, x1, y1]
}

/** Maps a point from one box onto another (scaling ink, polylines and lines with their bounds). */
export function mapPoint(p: Pt2, from: Rect4, to: Rect4): Pt2 {
  const fw = from[2] - from[0]
  const fh = from[3] - from[1]
  const sx = fw === 0 ? 1 : (to[2] - to[0]) / fw
  const sy = fh === 0 ? 1 : (to[3] - to[1]) / fh
  return [to[0] + (p[0] - from[0]) * sx, to[1] + (p[1] - from[1]) * sy]
}

export function moveRect(r: Rect4, dx: number, dy: number): Rect4 {
  return [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]
}

/** Keeps a move within the page: the moved boxes stay fully on it (as far as they fit). */
export function clampMove(
  boxes: readonly Rect4[],
  dx: number,
  dy: number,
  page: { width: number; height: number }
): [number, number] {
  let lo = -Infinity
  let hi = Infinity
  let loY = -Infinity
  let hiY = Infinity
  for (const b of boxes) {
    lo = Math.max(lo, -b[0])
    hi = Math.min(hi, page.width - b[2])
    loY = Math.max(loY, -b[1])
    hiY = Math.min(hiY, page.height - b[3])
  }
  const cx = lo > hi ? dx : Math.min(hi, Math.max(lo, dx))
  const cy = loY > hiY ? dy : Math.min(hiY, Math.max(loY, dy))
  return [cx, cy]
}
