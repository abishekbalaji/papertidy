import type { AnnotInfo } from '../engine-types'

/** Page-space point. */
export type Pt = readonly [number, number]

/** Distance from p to the segment a–b. */
export function segmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

export function polylineDistance(p: Pt, pts: readonly Pt[], closed = false): number {
  if (pts.length === 0) return Infinity
  const first = pts[0]
  if (pts.length === 1 && first) return Math.hypot(p[0] - first[0], p[1] - first[1])
  let best = Infinity
  const n = closed ? pts.length : pts.length - 1
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    if (a && b) best = Math.min(best, segmentDistance(p, a, b))
  }
  return best
}

/** Even-odd point-in-polygon. */
export function insidePolygon(p: Pt, pts: readonly Pt[]): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]
    const b = pts[j]
    if (!a || !b) continue
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0])
      inside = !inside
  }
  return inside
}

/** A MuPDF quad [ulx, uly, urx, ury, llx, lly, lrx, lry] as a polygon in drawing order. */
export function quadPolygon(q: readonly number[]): Pt[] {
  return [
    [q[0] ?? 0, q[1] ?? 0],
    [q[2] ?? 0, q[3] ?? 0],
    [q[6] ?? 0, q[7] ?? 0],
    [q[4] ?? 0, q[5] ?? 0]
  ]
}

function inRect(p: Pt, r: readonly number[], pad = 0): boolean {
  return (
    p[0] >= (r[0] ?? 0) - pad &&
    p[0] <= (r[2] ?? 0) + pad &&
    p[1] >= (r[1] ?? 0) - pad &&
    p[1] <= (r[3] ?? 0) + pad
  )
}

/** Replies are shown in their parent's thread, not as their own target on the page. */
export function isReply(a: AnnotInfo): boolean {
  return a.inReplyTo !== null && a.replyType !== 'Group'
}

/**
 * Whether a page-space point "touches" an annotation. Strokes count within
 * `tol` (page units) of the line; filled shapes, markup and boxes inside.
 */
export function hitsAnnotation(a: AnnotInfo, p: Pt, tol: number): boolean {
  if (a.hidden || isReply(a)) return false
  if (!inRect(p, a.rect, tol)) return false
  const reach = Math.max(tol, a.borderWidth / 2 + tol / 2)
  const filled = a.interiorColor.length > 0
  switch (a.type) {
    case 'Highlight':
    case 'Underline':
    case 'StrikeOut':
    case 'Squiggly':
      return (a.quads ?? []).some(
        (q) => insidePolygon(p, quadPolygon(q)) || polylineDistance(p, quadPolygon(q), true) <= tol
      )
    case 'Ink':
      return (a.ink ?? []).some((s) => polylineDistance(p, s) <= reach)
    case 'Line':
      return a.line ? segmentDistance(p, a.line[0], a.line[1]) <= reach : true
    case 'PolyLine':
      return polylineDistance(p, a.vertices ?? []) <= reach
    case 'Polygon': {
      const v = a.vertices ?? []
      return (filled && insidePolygon(p, v)) || polylineDistance(p, v, true) <= reach
    }
    case 'Square': {
      if (filled) return true
      const [x0, y0, x1, y1] = a.rect
      const outline: Pt[] = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1]
      ]
      return polylineDistance(p, outline, true) <= reach + a.borderWidth / 2
    }
    case 'Circle': {
      const [x0, y0, x1, y1] = a.rect
      const rx = (x1 - x0) / 2
      const ry = (y1 - y0) / 2
      if (rx <= 0 || ry <= 0) return true
      const nx = (p[0] - (x0 + rx)) / rx
      const ny = (p[1] - (y0 + ry)) / ry
      const r = Math.hypot(nx, ny)
      if (filled && r <= 1) return true
      // Near the outline, measured roughly in page units.
      return Math.abs(r - 1) * Math.min(rx, ry) <= reach + a.borderWidth / 2
    }
    default:
      // Notes, free text, stamps and anything else: the box.
      return inRect(p, a.rect)
  }
}

/** The topmost annotation under a point (later in /Annots draws on top). */
export function hitAnnotation(annots: readonly AnnotInfo[], p: Pt, tol: number): AnnotInfo | null {
  for (let i = annots.length - 1; i >= 0; i--) {
    const a = annots[i]
    if (a && hitsAnnotation(a, p, tol)) return a
  }
  return null
}

/**
 * The annotations a marquee touches (M21): their bounds overlap the box at
 * all. Replies and pop-ups go with their parents, so they aren't picked.
 * The box's corners can come in any order.
 */
export function annotationsInBox(annots: readonly AnnotInfo[], a: Pt, b: Pt): number[] {
  const x0 = Math.min(a[0], b[0])
  const x1 = Math.max(a[0], b[0])
  const y0 = Math.min(a[1], b[1])
  const y1 = Math.max(a[1], b[1])
  return annots
    .filter((n) => n.type !== 'Popup' && !isReply(n))
    .filter((n) => {
      const [rx0, ry0, rx1, ry1] = n.rect
      return rx0 <= x1 && rx1 >= x0 && ry0 <= y1 && ry1 >= y0
    })
    .map((n) => n.id)
}
