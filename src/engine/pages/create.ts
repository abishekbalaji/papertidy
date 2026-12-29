import type * as Mupdf from 'mupdf'
import { jpegOrientation, placementMatrix, swapsSides, type Orientation } from '@shared/convert/exif'
import { PAPER, type ImageInput, type ImagePageOptions, type PaperName } from '@shared/convert/convert'
import { mupdfModule } from '../annotations/annotations'

/**
 * Creating pages (M14, D-037): blank documents and pages that each hold
 * one image. JPEG and JPEG 2000 go in as they are (no re-encoding);
 * other formats MuPDF reads are stored losslessly; WebP and the like
 * come decoded by Chromium as RGBA pixels. EXIF orientation is applied
 * by the placement matrix, since MuPDF ignores it (S65).
 */

/** Resolution assumed for "fit" pages when an image states none (MuPDF then says 96) or 72. */
export const FIT_DPI = 150

function imageOf(input: ImageInput): { image: Mupdf.Image; orientation: Orientation } {
  const M = mupdfModule()
  if (input.kind === 'encoded') {
    const image = new M.Image(input.bytes)
    return { image, orientation: jpegOrientation(input.bytes) }
  }
  const { width, height, rgba } = input
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    rgba.length !== width * height * 4
  )
    throw new Error('bad pixels')
  const opaque = rgba.every((v, i) => i % 4 !== 3 || v === 255)
  const pm = new M.Pixmap(M.ColorSpace.DeviceRGB, [0, 0, width, height], !opaque)
  const px = pm.getPixels()
  if (opaque) {
    for (let i = 0, o = 0; i < rgba.length; i += 4, o += 3) {
      px[o] = rgba[i] ?? 0
      px[o + 1] = rgba[i + 1] ?? 0
      px[o + 2] = rgba[i + 2] ?? 0
    }
  } else {
    // MuPDF pixmaps with alpha are premultiplied; canvas pixels are not.
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i + 3] ?? 255
      px[i] = Math.round(((rgba[i] ?? 0) * a) / 255)
      px[i + 1] = Math.round(((rgba[i + 1] ?? 0) * a) / 255)
      px[i + 2] = Math.round(((rgba[i + 2] ?? 0) * a) / 255)
      px[i + 3] = a
    }
  }
  try {
    return { image: new M.Image(pm), orientation: 1 }
  } finally {
    pm.destroy()
  }
}

/** The image's upright size in points: at its stated resolution, or FIT_DPI. */
function naturalSize(image: Mupdf.Image, o: Orientation): [number, number] {
  // MuPDF reports 96 for images that state no resolution (S65): 96 and below count as unknown.
  const dpi = (r: number): number => (r > 96 && r <= 2400 ? r : FIT_DPI)
  const w = (image.getWidth() * 72) / dpi(image.getXResolution())
  const h = (image.getHeight() * 72) / dpi(image.getYResolution())
  return swapsSides(o) ? [h, w] : [w, h]
}

/** The page size and the box the image fills, for one image. */
export function layoutImagePage(
  natural: readonly [number, number],
  opts: ImagePageOptions
): { page: [number, number]; box: [number, number, number, number] } {
  const [iw, ih] = natural
  const m = Math.max(0, opts.margin)
  if (opts.size === 'fit') return { page: [iw + 2 * m, ih + 2 * m], box: [m, m, iw, ih] }
  let [pw, ph] = typeof opts.size === 'string' ? PAPER[opts.size] : [opts.size.width, opts.size.height]
  if (opts.autoOrient && iw > ih !== pw > ph) [pw, ph] = [ph, pw]
  const aw = Math.max(1, pw - 2 * m)
  const ah = Math.max(1, ph - 2 * m)
  const s = Math.min(aw / iw, ah / ih)
  const w = iw * s
  const h = ih * s
  return { page: [pw, ph], box: [(pw - w) / 2, (ph - h) / 2, w, h] }
}

/** Adds one page holding `input` at `at` (-1: at the end). */
export function addImagePage(
  doc: Mupdf.PDFDocument,
  input: ImageInput,
  opts: ImagePageOptions,
  at = -1
): void {
  const { image, orientation } = imageOf(input)
  try {
    const { page, box } = layoutImagePage(naturalSize(image, orientation), opts)
    const ref = doc.addImage(image)
    const [a, b, c, d, e, f] = placementMatrix(orientation, ...box).map((v) => Math.round(v * 1000) / 1000)
    const res = doc.addObject({ XObject: { Im0: ref } })
    doc.insertPage(
      at,
      doc.addPage([0, 0, page[0], page[1]], 0, res, `q ${a} ${b} ${c} ${d} ${e} ${f} cm /Im0 Do Q`)
    )
  } finally {
    image.destroy()
  }
}

/** A new PDF of one page per image, in order. */
export function imagesToPdf(inputs: readonly ImageInput[], opts: ImagePageOptions): Uint8Array {
  const doc = new (mupdfModule().PDFDocument)()
  try {
    for (const input of inputs) addImagePage(doc, input, opts)
    return doc.saveToBuffer('compress').asUint8Array().slice()
  } finally {
    doc.destroy()
  }
}

/** A new PDF of `count` blank pages. */
export function blankPdf(size: PaperName, landscape: boolean, count: number): Uint8Array {
  const doc = new (mupdfModule().PDFDocument)()
  try {
    const [w, h] = PAPER[size]
    const [pw, ph] = landscape ? [h, w] : [w, h]
    for (let i = 0; i < count; i++)
      doc.insertPage(-1, doc.addPage([0, 0, pw, ph], 0, doc.newDictionary(), ''))
    return doc.saveToBuffer('compress').asUint8Array().slice()
  } finally {
    doc.destroy()
  }
}
