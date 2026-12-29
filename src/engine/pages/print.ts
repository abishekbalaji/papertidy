import type * as Mupdf from 'mupdf'
import type { PrintedPage } from '@shared/pages/print'
import { mupdfModule } from '../annotations/annotations'

/**
 * Pages for printing (M17, D-040). Vector by default: MuPDF's SVG writer
 * with text as outlines, so text prints sharp at any printer resolution
 * (S74, S75). Or a PNG at a set resolution ("print as image", and "low
 * resolution only" documents).
 *
 * Both run the page by hand rather than with MuPDF's "Print" usage (which
 * only rasterizing offers): the page's content, then each annotation whose
 * Print flag is on and Hidden flag off, comments and form fields as chosen.
 * Print layer states come from the job's copy's rewritten layer
 * configuration (`writePrintLayerConfig`). Grayscale puts a device in front
 * that turns colours and images gray, so the page stays vector.
 */

const HIDDEN = 2
const PRINT = 4

export interface PageOptions {
  readonly annotations: boolean
  readonly forms: boolean
  readonly grayscale: boolean
  /** A picture at this resolution; null for vector. */
  readonly dpi: number | null
}

/** A device in front of `target` that turns every colour and image gray (shadings pass through). */
export function grayDevice(target: Mupdf.Device): Mupdf.Device {
  const M = mupdfModule()
  const G = M.ColorSpace.DeviceGray
  const gray = (cs: Mupdf.ColorSpace, c: number[]): [number] => {
    const v = (i: number): number => c[i] ?? 0
    if (cs.isGray()) return [v(0)]
    if (cs.isRGB()) return [0.3 * v(0) + 0.59 * v(1) + 0.11 * v(2)]
    if (cs.isCMYK()) return [1 - Math.min(1, 0.3 * v(0) + 0.59 * v(1) + 0.11 * v(2) + v(3))]
    return [c.length ? c.reduce((a, b) => a + b, 0) / c.length : 0]
  }
  const grayImage = (img: Mupdf.Image): Mupdf.Image => {
    if (img.getImageMask()) return img
    const cs = img.getColorSpace()
    if (!cs || cs.isGray()) return img
    const pm = img.toPixmap()
    try {
      const g = pm.convertToColorSpace(G, true)
      const mask = img.getMask()
      return mask ? new M.Image(g, mask) : new M.Image(g)
    } finally {
      pm.destroy()
    }
  }
  return new M.Device({
    close: () => {
      target.close()
    },
    fillPath: (p, eo, ctm, cs, c, a) => {
      target.fillPath(p, eo, ctm, G, gray(cs, c), a)
    },
    strokePath: (p, s, ctm, cs, c, a) => {
      target.strokePath(p, s, ctm, G, gray(cs, c), a)
    },
    clipPath: (p, eo, ctm) => {
      target.clipPath(p, eo, ctm)
    },
    clipStrokePath: (p, s, ctm) => {
      target.clipStrokePath(p, s, ctm)
    },
    fillText: (t, ctm, cs, c, a) => {
      target.fillText(t, ctm, G, gray(cs, c), a)
    },
    strokeText: (t, s, ctm, cs, c, a) => {
      target.strokeText(t, s, ctm, G, gray(cs, c), a)
    },
    clipText: (t, ctm) => {
      target.clipText(t, ctm)
    },
    clipStrokeText: (t, s, ctm) => {
      target.clipStrokeText(t, s, ctm)
    },
    ignoreText: (t, ctm) => {
      target.ignoreText(t, ctm)
    },
    fillShade: (sh, ctm, a) => {
      target.fillShade(sh, ctm, a)
    },
    fillImage: (img, ctm, a) => {
      target.fillImage(grayImage(img), ctm, a)
    },
    fillImageMask: (img, ctm, cs, c, a) => {
      target.fillImageMask(img, ctm, G, gray(cs, c), a)
    },
    clipImageMask: (img, ctm) => {
      target.clipImageMask(img, ctm)
    },
    popClip: () => {
      target.popClip()
    },
    beginMask: (r, lum, cs, c) => {
      target.beginMask(r, lum, G, gray(cs, c))
    },
    endMask: () => {
      target.endMask()
    },
    beginGroup: (r, cs, iso, ko, bm, a) => {
      target.beginGroup(r, cs, iso, ko, bm, a)
    },
    endGroup: () => {
      target.endGroup()
    },
    beginTile: (area, view, xs, ys, ctm, id, docId) => target.beginTile(area, view, xs, ys, ctm, id, docId),
    endTile: () => {
      target.endTile()
    }
  })
}

/** Runs what prints of a page: its content, then the annotations that print. */
function runPrinted(page: Mupdf.PDFPage, dev: Mupdf.Device, m: Mupdf.Matrix, o: PageOptions): void {
  page.runPageContents(dev, m)
  const prints = (a: Mupdf.PDFAnnotation): boolean => {
    const f = a.getFlags()
    return (f & PRINT) !== 0 && (f & HIDDEN) === 0
  }
  if (o.annotations)
    for (const a of page.getAnnotations()) if (a.getType() !== 'Widget' && prints(a)) a.run(dev, m)
  if (o.forms) for (const w of page.getWidgets()) if (prints(w)) w.run(dev, m)
}

/** One page for printing, in page space (its own size in points). */
export function printPage(page: Mupdf.PDFPage, o: PageOptions): PrintedPage {
  const M = mupdfModule()
  const [x0, y0, x1, y1] = page.getBounds()
  const width = x1 - x0
  const height = y1 - y0
  if (o.dpi === null) {
    const buf = new M.Buffer()
    const writer = new M.DocumentWriter(buf, 'svg', 'text=path')
    const dev = writer.beginPage([x0, y0, x1, y1])
    const front = o.grayscale ? grayDevice(dev) : dev
    runPrinted(page, front, M.Matrix.identity, o)
    if (front !== dev) front.close()
    writer.endPage()
    writer.close()
    return { kind: 'svg', svg: buf.asString(), width, height }
  }
  const s = o.dpi / 72
  const m = M.Matrix.scale(s, s)
  const box = M.Rect.transform([x0, y0, x1, y1], m)
  const pm = new M.Pixmap(o.grayscale ? M.ColorSpace.DeviceGray : M.ColorSpace.DeviceRGB, box, false)
  try {
    pm.clear(255)
    const dev = new M.DrawDevice(M.Matrix.identity, pm)
    runPrinted(page, dev, m, o)
    dev.close()
    return { kind: 'png', png: pm.asPNG().slice(), width, height }
  } finally {
    pm.destroy()
  }
}
