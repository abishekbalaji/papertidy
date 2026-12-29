/**
 * The single geometry module (docs/ARCHITECTURE.md). All conversions between MuPDF page
 * space and screen pixels go through here.
 *
 * MuPDF page space (verified in spike S7, see DECISIONS.md):
 *   - origin at the top-left of the page's CropBox, y down, 1 unit = 1 pt
 *   - /Rotate is already applied: a /Rotate 90 Letter page is 792 × 612
 *   - getBounds(), structured-text quads, annotation rects/quads/ink, link
 *     bounds and search hits all use it
 *
 * Screen pixels for a rendered page: page space × viewMatrix(scale, rotation),
 * shifted so the rendered bitmap's top-left is (0, 0).
 */

export type Point = readonly [number, number]
export type Rect = readonly [number, number, number, number]
export type Matrix = readonly [number, number, number, number, number, number]
export type Quad = readonly [number, number, number, number, number, number, number, number]
export type ViewRotation = 0 | 90 | 180 | 270

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** Same convention as MuPDF: concat(a, b) applies a first, then b. */
export function concat(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5]
  ]
}

export function scaleMatrix(sx: number, sy = sx): Matrix {
  return [sx, 0, 0, sy, 0, 0]
}

export function translateMatrix(tx: number, ty: number): Matrix {
  return [1, 0, 0, 1, tx, ty]
}

/** Exact for multiples of 90° (no float noise), like MuPDF's fz_rotate. */
export function rotateMatrix(degrees: number): Matrix {
  const d = ((degrees % 360) + 360) % 360
  if (d === 0) return IDENTITY
  if (d === 90) return [0, 1, -1, 0, 0, 0]
  if (d === 180) return [-1, 0, 0, -1, 0, 0]
  if (d === 270) return [0, -1, 1, 0, 0, 0]
  const r = (d * Math.PI) / 180
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2]
  if (det === 0) throw new Error('singular matrix')
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -m[4] * a - m[5] * c, -m[4] * b - m[5] * d]
}

export function transformPoint([x, y]: Point, m: Matrix): Point {
  return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]]
}

/** Bounding box of a transformed rect. */
export function transformRect([x0, y0, x1, y1]: Rect, m: Matrix): Rect {
  const pts = [
    transformPoint([x0, y0], m),
    transformPoint([x1, y0], m),
    transformPoint([x0, y1], m),
    transformPoint([x1, y1], m)
  ]
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

export function quadBounds(q: Quad): Rect {
  const xs = [q[0], q[2], q[4], q[6]]
  const ys = [q[1], q[3], q[5], q[7]]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** The matrix the engine renders with: page space → unshifted device space. */
export function viewMatrix(scale: number, rotation: ViewRotation): Matrix {
  return concat(scaleMatrix(scale), rotateMatrix(rotation))
}

/**
 * Integer pixel box of a page rendered at `scale` and `rotation`. The engine
 * allocates exactly this bitmap; its (x0, y0) is the bitmap's top-left.
 * The epsilon absorbs float noise so a 612 pt page at scale 1 is 612 px.
 */
export function renderBox(pageBounds: Rect, scale: number, rotation: ViewRotation): Rect {
  const b = transformRect(pageBounds, viewMatrix(scale, rotation))
  const eps = 1e-6
  // `+ 0` turns -0 (from Math.ceil(-tiny)) into 0.
  return [
    Math.floor(b[0] + eps) + 0,
    Math.floor(b[1] + eps) + 0,
    Math.ceil(b[2] - eps) + 0,
    Math.ceil(b[3] - eps) + 0
  ]
}

export interface PageView {
  /** From the engine's pageBounds (MuPDF page space). */
  readonly pageBounds: Rect
  /** zoom × devicePixelRatio for bitmap pixels; zoom alone for CSS pixels. */
  readonly scale: number
  readonly rotation: ViewRotation
}

/** Page space → pixel offset within the rendered bitmap. */
export function pageToPixelMatrix(view: PageView): Matrix {
  const box = renderBox(view.pageBounds, view.scale, view.rotation)
  return concat(viewMatrix(view.scale, view.rotation), translateMatrix(-box[0], -box[1]))
}

export function pageToPixel(p: Point, view: PageView): Point {
  return transformPoint(p, pageToPixelMatrix(view))
}

export function pixelToPage(p: Point, view: PageView): Point {
  return transformPoint(p, invert(pageToPixelMatrix(view)))
}

export function pageRectToPixels(r: Rect, view: PageView): Rect {
  return transformRect(r, pageToPixelMatrix(view))
}
