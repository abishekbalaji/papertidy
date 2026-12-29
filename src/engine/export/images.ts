import type * as Mupdf from 'mupdf'
import { mupdfModule } from '../annotations/annotations'
import { imagePlacements } from '../content/page-content'

/**
 * Images out of a PDF (M14, D-037): pages rendered as images, and the
 * images a document holds, in their original format where possible.
 */

export type RasterFormat = 'png' | 'jpeg' | 'webp'

export interface RasterOptions {
  /** 36–1200 dpi. */
  readonly dpi: number
  /** JPEG and WebP quality, 10–100. */
  readonly quality: number
}

/** A page rendered at `dpi` (white background, annotations drawn), RGB. */
function render(page: Mupdf.Page, dpi: number): Mupdf.Pixmap {
  const M = mupdfModule()
  const s = dpi / 72
  return page.toPixmap(M.Matrix.scale(s, s), M.ColorSpace.DeviceRGB, false, true)
}

/** A page as PNG or JPEG bytes. */
export function pageImage(page: Mupdf.Page, format: 'png' | 'jpeg', opts: RasterOptions): Uint8Array {
  const pm = render(page, opts.dpi)
  try {
    return format === 'png' ? pm.asPNG().slice() : pm.asJPEG(opts.quality).slice()
  } finally {
    pm.destroy()
  }
}

/** A page as RGBA pixels (for encoders outside MuPDF: WebP). */
export function pagePixels(
  page: Mupdf.Page,
  dpi: number
): { width: number; height: number; rgba: Uint8ClampedArray } {
  const pm = render(page, dpi)
  try {
    const w = pm.getWidth()
    const h = pm.getHeight()
    const src = pm.getPixels()
    const rgba = new Uint8ClampedArray(w * h * 4)
    for (let i = 0, o = 0; o < rgba.length; i += 3, o += 4) {
      rgba[o] = src[i] ?? 0
      rgba[o + 1] = src[i + 1] ?? 0
      rgba[o + 2] = src[i + 2] ?? 0
      rgba[o + 3] = 255
    }
    return { width: w, height: h, rgba }
  } finally {
    pm.destroy()
  }
}

export interface ExtractedImage {
  /** 1-based page it is first drawn on. */
  readonly page: number
  readonly ext: 'jpg' | 'jp2' | 'j2k' | 'png'
  readonly bytes: Uint8Array
}

const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)

/** The single filter of an image stream (null for none or a chain). */
function singleFilter(ref: Mupdf.PDFObject): string | null {
  const f = ref.get('Filter')
  if (f.isName()) return f.asName()
  if (f.isArray() && f.length === 1) return nameOf(f.get(0))
  return null
}

/** A colour space a JPEG file shows as it is (no Decode, device or ICC). */
function plainColor(ref: Mupdf.PDFObject): boolean {
  if (!ref.get('Decode').isNull()) return false
  const cs = ref.get('ColorSpace')
  const n = nameOf(cs)
  if (n !== null) return ['DeviceGray', 'DeviceRGB', 'DeviceCMYK', 'G', 'RGB', 'CMYK'].includes(n)
  return cs.isArray() && nameOf(cs.get(0)) === 'ICCBased'
}

/** The image as PNG, with its soft mask as transparency when the sizes match. */
function asPng(doc: Mupdf.PDFDocument, ref: Mupdf.PDFObject): Uint8Array {
  const M = mupdfModule()
  const image = doc.loadImage(ref)
  try {
    const base = image.toPixmap()
    try {
      if (base.getColorSpace() === null) {
        // A stencil mask (it paints in the fill colour): black where it paints, transparent elsewhere.
        const w = base.getWidth()
        const h = base.getHeight()
        const a = base.getPixels()
        const n = base.getNumberOfComponents() + base.getAlpha()
        const out = new M.Pixmap(M.ColorSpace.DeviceRGB, [0, 0, w, h], true)
        try {
          const px = out.getPixels()
          px.fill(0)
          for (let p = 0; p < w * h; p++) px[p * 4 + 3] = a[p * n] ?? 0
          return out.asPNG().slice()
        } finally {
          out.destroy()
        }
      }
      const rgb =
        base.getColorSpace()?.getNumberOfComponents() === 3
          ? base
          : base.convertToColorSpace(M.ColorSpace.DeviceRGB)
      try {
        const sm = ref.get('SMask')
        const w = rgb.getWidth()
        const h = rgb.getHeight()
        const maskImage = sm.isStream() ? doc.loadImage(sm) : null
        if (!maskImage || maskImage.getWidth() !== w || maskImage.getHeight() !== h) {
          maskImage?.destroy()
          return rgb.asPNG().slice()
        }
        const mask = maskImage.toPixmap()
        maskImage.destroy()
        try {
          const out = new M.Pixmap(M.ColorSpace.DeviceRGB, [0, 0, w, h], true)
          try {
            const px = out.getPixels()
            const c = rgb.getPixels()
            const a = mask.getPixels()
            const n = rgb.getNumberOfComponents() + rgb.getAlpha()
            const mn = mask.getNumberOfComponents() + mask.getAlpha()
            for (let p = 0; p < w * h; p++) {
              const alpha = a[p * mn] ?? 255
              // MuPDF pixmaps with alpha are premultiplied.
              for (let k = 0; k < 3; k++) px[p * 4 + k] = Math.round(((c[p * n + k] ?? 0) * alpha) / 255)
              px[p * 4 + 3] = alpha
            }
            return out.asPNG().slice()
          } finally {
            out.destroy()
          }
        } finally {
          mask.destroy()
        }
      } finally {
        if (rgb !== base) rgb.destroy()
      }
    } finally {
      base.destroy()
    }
  } finally {
    image.destroy()
  }
}

/**
 * The images the pages draw (pages and their forms), each once, in page
 * order. JPEG and JPEG 2000 come out as they are stored; anything else
 * (and JPEGs with a Decode array or an unusual colour space) as PNG.
 * Inline images (inside page content) aren't extracted; `inline` counts them.
 */
export function extractImages(
  doc: Mupdf.PDFDocument,
  onPage?: (done: number, total: number) => void
): { images: ExtractedImage[]; inline: number; failed: number } {
  const seen = new Set<number>()
  const images: ExtractedImage[] = []
  let inline = 0
  let failed = 0
  const n = doc.countPages()
  for (let p = 0; p < n; p++) {
    let placements: ReturnType<typeof imagePlacements>
    try {
      placements = imagePlacements(doc, p)
    } catch {
      placements = []
    }
    for (const pl of placements) {
      if (pl.kind === 'inline') {
        inline++
        continue
      }
      const ref = pl.ref
      if (!ref?.isIndirect() || seen.has(ref.asIndirect())) continue
      seen.add(ref.asIndirect())
      try {
        const filter = singleFilter(ref)
        const masked = !ref.get('SMask').isNull() || !ref.get('Mask').isNull()
        if (filter === 'DCTDecode' && plainColor(ref) && !masked) {
          images.push({ page: p + 1, ext: 'jpg', bytes: ref.readRawStream().asUint8Array().slice() })
        } else if (filter === 'JPXDecode' && !masked) {
          const raw = ref.readRawStream().asUint8Array().slice()
          // A JP2 file starts with its signature box; otherwise it's a bare codestream.
          const jp2 = raw[4] === 0x6a && raw[5] === 0x50
          images.push({ page: p + 1, ext: jp2 ? 'jp2' : 'j2k', bytes: raw })
        } else {
          images.push({ page: p + 1, ext: 'png', bytes: asPng(doc, ref) })
        }
      } catch {
        failed++
      }
    }
    onPage?.(p + 1, n)
  }
  return { images, inline, failed }
}
