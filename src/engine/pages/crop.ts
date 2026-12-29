import type * as Mupdf from 'mupdf'
import { mupdfModule } from '../annotations/annotations'

/**
 * Crop boxes (M5). Rects are MuPDF page space, as `getBounds` reports it
 * (rotated, y down, origin at the current crop box), which is what
 * `setPageBox` takes (S20).
 */

export type Rect = readonly [number, number, number, number]

/** Pages are at least this big (PDF's smallest page size is 3 pt). */
export const MIN_CROP = 3

/** A crop must stay inside the page as it is now and leave at least MIN_CROP each way. */
export function validCrop(bounds: Rect, rect: Rect): boolean {
  const [bx0, by0, bx1, by1] = bounds
  const [x0, y0, x1, y1] = rect
  const eps = 0.5
  return (
    [x0, y0, x1, y1].every(Number.isFinite) &&
    x0 >= bx0 - eps &&
    y0 >= by0 - eps &&
    x1 <= bx1 + eps &&
    y1 <= by1 + eps &&
    x1 - x0 >= MIN_CROP &&
    y1 - y0 >= MIN_CROP
  )
}

/** Sets the page's crop box, or with null removes it (the whole MediaBox shows again). */
export function cropPage(doc: Mupdf.PDFDocument, index: number, rect: Rect | null): void {
  if (rect) {
    doc.loadPage(index).setPageBox('CropBox', [...rect])
    return
  }
  const obj = doc.findPage(index)
  obj.delete('CropBox')
  // A crop box inherited from the page tree still applies: override it with the MediaBox.
  if (!obj.getInheritable('CropBox').isNull()) obj.put('CropBox', obj.getInheritable('MediaBox'))
}

/** Grey levels at or below this count as ink (S21: anti-aliased edges stay in). */
const INK = 240

/**
 * Where the page's visible content is (S21): the non-white pixels of a
 * render at `scale`, in page space. Null for a blank page. A white
 * full-page background doesn't count, unlike a bounding-box device.
 */
export function contentBounds(page: Mupdf.Page, scale = 0.5): Rect | null {
  const m = mupdfModule()
  const pm = page.toPixmap(m.Matrix.scale(scale, scale), m.ColorSpace.DeviceGray, false, true)
  try {
    const w = pm.getWidth()
    const h = pm.getHeight()
    const px = pm.getPixels()
    let x0 = w
    let y0 = h
    let x1 = -1
    let y1 = -1
    for (let y = 0; y < h; y++) {
      const row = y * w
      for (let x = 0; x < w; x++) {
        if ((px[row + x] ?? 255) <= INK) {
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
      }
    }
    if (x1 < 0) return null
    const [ox, oy] = page.getBounds()
    // Whole pixels out, so nothing visible is cut.
    return [x0 / scale + ox, y0 / scale + oy, (x1 + 1) / scale + ox, (y1 + 1) / scale + oy]
  } finally {
    pm.destroy()
  }
}

/** The content bounds grown by `padding`, kept inside the page. */
export function padded(bounds: Rect, content: Rect, padding: number): Rect {
  const [bx0, by0, bx1, by1] = bounds
  const [x0, y0, x1, y1] = content
  return [
    Math.max(bx0, x0 - padding),
    Math.max(by0, y0 - padding),
    Math.min(bx1, x1 + padding),
    Math.min(by1, y1 + padding)
  ]
}
