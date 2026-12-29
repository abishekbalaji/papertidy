import type * as Mupdf from 'mupdf'
import type { ImageCounts, ImageSettings, ImageSkip } from '@shared/convert/optimize'
import { mupdfModule } from '../annotations/annotations'
import { imagePlacements } from '../content/page-content'
import type { Matrix } from '../content/gstate'

/**
 * Lossy image optimizing (M12, D-035): downsample images drawn above a
 * resolution, re-encode them as JPEG, optionally turn them grey.
 *
 * - **Resolution** is the image's pixels over the largest size it is drawn
 *   at (pages and forms, through `imagePlacements`). An image also drawn
 *   where PaperTidy can't see its size (comment appearances, patterns, Type 3
 *   glyphs, soft-mask groups) is left alone.
 * - **Pixels** come from MuPDF: the image is decoded (Decode arrays and
 *   16-bit data applied) and drawn into a smaller pixmap by its smooth
 *   scaler. A soft mask is scaled to the same size.
 * - **Encoding:** JPEG when it is smaller than what the image had; else the
 *   scaled pixels, compressed with Flate when the file is written. CMYK
 *   stays CMYK and is never JPEG'd: MuPDF's JPEG encoder writes RGB (S60).
 * - **Left as they are:** 1-bit images and stencil masks, colour-key masks,
 *   and images inside page content (inline). Indexed images (few colours:
 *   JPEG would blur them) and spot-colour or Lab images are left too, unless
 *   Grayscale asks for them grey (then losslessly).
 */

/** `resolve()` and `get()` throw on a missing (null) object (D-003). */
const resolved = (o: Mupdf.PDFObject): Mupdf.PDFObject => (o.isNull() ? o : o.resolve())
const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)

const MAX_DEPTH = 12

/** Images drawn somewhere PaperTidy can't measure: comment appearances, patterns, Type 3 glyphs, soft-mask groups. */
export function imagesElsewhere(doc: Mupdf.PDFDocument): Set<number> {
  const out = new Set<number>()
  const seenForms = new Set<number>()
  const walkResources = (res: Mupdf.PDFObject, depth: number): void => {
    if (!res.isDictionary() || depth > MAX_DEPTH) return
    const xo = res.get('XObject')
    if (!xo.isDictionary()) return
    xo.forEach((x) => {
      if (!x.isStream()) return
      const sub = nameOf(x.get('Subtype'))
      if (sub === 'Image' && x.isIndirect()) out.add(x.asIndirect())
      else if (sub === 'Form') walkStream(x, depth + 1)
    })
  }
  const walkStream = (s: Mupdf.PDFObject, depth: number): void => {
    if (!s.isStream()) return
    if (s.isIndirect()) {
      if (seenForms.has(s.asIndirect())) return
      seenForms.add(s.asIndirect())
    }
    walkResources(s.get('Resources'), depth)
  }
  const walkGState = (g: Mupdf.PDFObject): void => {
    const sm = resolved(g)
    if (!sm.isDictionary()) return
    const mask = resolved(sm.get('SMask'))
    if (mask.isDictionary()) walkStream(mask.get('G'), 0)
  }
  for (let n = 1; n < doc.countObjects(); n++) {
    const o = doc.newIndirect(n)
    const r = resolved(o)
    if (!r.isDictionary()) continue
    const ap = r.get('AP')
    if (ap.isDictionary())
      for (const k of ['N', 'R', 'D']) {
        const v = ap.get(k)
        if (v.isStream()) walkStream(v, 0)
        else if (v.isDictionary())
          v.forEach((s) => {
            walkStream(s, 0)
          })
      }
    if (o.isStream() && r.get('PatternType').isNumber()) walkStream(o, 0)
    if (nameOf(r.get('Subtype')) === 'Type3') walkResources(r.get('Resources'), 0)
    walkGState(r)
    const gstates = r.get('ExtGState')
    if (gstates.isDictionary())
      gstates.forEach((g) => {
        walkGState(g)
      })
  }
  return out
}

/** The size (points) a unit square is drawn at by `ctm`. */
function drawnSize(ctm: Matrix): [number, number] {
  return [Math.hypot(ctm[0], ctm[1]), Math.hypot(ctm[2], ctm[3])]
}

interface Placed {
  readonly ref: Mupdf.PDFObject
  /** The lowest resolution it is drawn at (the largest placement), dpi. */
  dpi: number
}

/** Every image XObject drawn on a page or in a form, with its effective resolution; and how many inline images there are. */
export function placedImages(doc: Mupdf.PDFDocument): { images: Map<number, Placed>; inline: number } {
  const images = new Map<number, Placed>()
  let inline = 0
  for (let i = 0; i < doc.countPages(); i++) {
    let placements
    try {
      placements = imagePlacements(doc, i)
    } catch {
      continue
    }
    for (const p of placements) {
      if (p.kind === 'inline') {
        inline++
        continue
      }
      const ref = p.ref
      if (!ref?.isIndirect()) continue
      const [wPt, hPt] = drawnSize(p.ctm)
      const w = resolved(ref).get('Width')
      const h = resolved(ref).get('Height')
      if (!w.isNumber() || !h.isNumber() || wPt <= 0 || hPt <= 0) continue
      const dpi = Math.min((w.asNumber() * 72) / wPt, (h.asNumber() * 72) / hPt)
      const num = ref.asIndirect()
      const known = images.get(num)
      if (known) known.dpi = Math.min(known.dpi, dpi)
      else images.set(num, { ref, dpi })
    }
  }
  return { images, inline }
}

type Kind = 'gray' | 'rgb' | 'cmyk' | 'indexed' | 'other' | 'fromData'

/** The image's colour space as PaperTidy handles it. */
function colorKind(ref: Mupdf.PDFObject): Kind {
  const cs = resolved(ref.get('ColorSpace'))
  const byName = (n: string | null): Kind | null =>
    n === 'DeviceGray' || n === 'G'
      ? 'gray'
      : n === 'DeviceRGB' || n === 'RGB'
        ? 'rgb'
        : n === 'DeviceCMYK' || n === 'CMYK'
          ? 'cmyk'
          : null
  if (cs.isName()) return byName(cs.asName()) ?? 'other'
  if (cs.isArray()) {
    const family = nameOf(cs.get(0))
    if (family === 'ICCBased') {
      const n = resolved(cs.get(1)).get('N')
      const comps = n.isNumber() ? n.asNumber() : 0
      return comps === 1 ? 'gray' : comps === 3 ? 'rgb' : comps === 4 ? 'cmyk' : 'other'
    }
    if (family === 'Indexed' || family === 'I') return 'indexed'
    return 'other'
  }
  // No colour space: JPEG 2000 carries its own.
  return lastFilter(ref) === 'JPXDecode' ? 'fromData' : 'other'
}

function lastFilter(ref: Mupdf.PDFObject): string | null {
  const f = resolved(ref.get('Filter'))
  if (f.isName()) return f.asName()
  if (f.isArray() && f.length > 0) return nameOf(f.get(f.length - 1))
  return null
}

function skipReason(ref: Mupdf.PDFObject, kind: Kind, grayscale: boolean): ImageSkip | null {
  const r = resolved(ref)
  if (r.get('ImageMask').isBoolean() && r.get('ImageMask').asBoolean()) return 'bilevel'
  const bpc = r.get('BitsPerComponent')
  if (bpc.isNumber() && bpc.asNumber() === 1) return 'bilevel'
  if (!r.get('Mask').isNull() || !r.get('SMaskInData').isNull()) return 'mask'
  // Grayscale turns these grey too (losslessly); otherwise they are left alone.
  if (kind === 'indexed' && !grayscale) return 'indexed'
  if (kind === 'other' && !grayscale) return 'colorspace'
  return null
}

/** Draws `image` into a `w`×`h` pixmap in `cs` (MuPDF's smooth scaling; colour converted if `cs` differs). */
function drawScaled(image: Mupdf.Image, cs: Mupdf.ColorSpace, w: number, h: number): Mupdf.Pixmap {
  const M = mupdfModule()
  const pm = new M.Pixmap(cs, [0, 0, w, h], false)
  pm.clear(cs.getNumberOfComponents() === 4 ? 0 : 255)
  const dev = new M.DrawDevice(M.Matrix.identity, pm)
  try {
    dev.fillImage(image, [w, 0, 0, h, 0, 0], 1)
    dev.close()
  } finally {
    dev.destroy()
  }
  return pm
}

export interface ImageWork {
  readonly settings: ImageSettings | null
  readonly grayscale: boolean
}

/** Optimizes the document's images in place. `onImage` reports progress. */
export function optimizeImages(
  doc: Mupdf.PDFDocument,
  work: ImageWork,
  onImage?: (done: number, total: number) => void
): ImageCounts {
  const M = mupdfModule()
  const skipped: Partial<Record<ImageSkip, number>> = {}
  const skip = (why: ImageSkip, n = 1): void => {
    skipped[why] = (skipped[why] ?? 0) + n
  }
  let downsampled = 0
  let recompressed = 0
  let grayed = 0
  if (!work.settings && !work.grayscale) return { downsampled, recompressed, grayed, skipped }
  const { images, inline } = placedImages(doc)
  if (inline > 0) skip('inline', inline)
  const elsewhere = imagesElsewhere(doc)
  /** Soft masks already scaled, by object number: the size they were scaled to. */
  const masks = new Map<number, string>()
  let done = 0
  for (const [num, placed] of images) {
    onImage?.(done++, images.size)
    const ref = placed.ref
    if (elsewhere.has(num)) {
      skip('elsewhere')
      continue
    }
    const kind = colorKind(ref)
    const why = skipReason(ref, kind, work.grayscale)
    if (why) {
      skip(why)
      continue
    }
    let image: Mupdf.Image
    let full: Mupdf.Pixmap
    try {
      image = doc.loadImage(ref)
      full = image.toPixmap()
    } catch {
      skip('unreadable')
      continue
    }
    try {
      const w = image.getWidth()
      const h = image.getHeight()
      const s =
        work.settings && placed.dpi > work.settings.downsampleAbove ? work.settings.targetDpi / placed.dpi : 1
      const nw = Math.max(1, Math.round(w * s))
      const nh = Math.max(1, Math.round(h * s))
      const down = nw < w && nh <= h
      const srcCs = full.getColorSpace() ?? M.ColorSpace.DeviceRGB
      const comps = srcCs.getNumberOfComponents()
      const cmyk = comps === 4
      const gray = work.grayscale && comps !== 1
      const outCs = gray ? M.ColorSpace.DeviceGray : srcCs
      // A soft mask shared with an image scaled to another size can't follow both.
      const sm = ref.get('SMask')
      const maskNum = sm.isIndirect() ? sm.asIndirect() : -1
      const size = `${nw}x${nh}`
      if (down && maskNum >= 0 && masks.has(maskNum) && masks.get(maskNum) !== size) {
        skip('mask')
        continue
      }
      if (!down && !gray && !work.settings) continue
      const before = ref.readRawStream().getLength()
      const wasJpeg = lastFilter(ref) === 'DCTDecode'
      // The colour pixels alone (a soft mask is kept apart), scaled and converted.
      const base = new M.Image(full)
      const pm = down || gray ? drawScaled(base, outCs, down ? nw : w, down ? nh : h) : full
      try {
        let jpeg: Uint8Array | null = null
        // Indexed and special colour spaces are never JPEG'd (they are only here to turn grey).
        const jpegOk = (!cmyk || gray) && kind !== 'indexed' && kind !== 'other'
        if (work.settings && jpegOk) {
          const j = pm.asJPEG(work.settings.jpegQuality)
          // Re-encoding a JPEG loses quality again: only for a real gain (unless it was scaled or greyed).
          const bar = wasJpeg && !down && !gray ? before * 0.8 : before
          if (j.length < bar) jpeg = j
        }
        const changed = jpeg !== null || down || gray
        if (!changed) {
          skip('notSmaller')
          continue
        }
        if (!jpeg && wasJpeg && !gray) {
          // Scaled pixels with Flate would likely be larger than the JPEG it had.
          skip('notSmaller')
          continue
        }
        if (jpeg) {
          ref.writeRawStream(jpeg)
          ref.put('Filter', doc.newName('DCTDecode'))
        } else {
          ref.writeStream(new Uint8Array(pm.getPixels()))
          ref.delete('Filter')
        }
        ref.delete('DecodeParms')
        ref.delete('Decode')
        ref.put('Width', pm.getWidth())
        ref.put('Height', pm.getHeight())
        ref.put('BitsPerComponent', 8)
        if (gray) ref.put('ColorSpace', doc.newName('DeviceGray'))
        else if (kind === 'fromData')
          ref.put('ColorSpace', doc.newName(cmyk ? 'DeviceCMYK' : comps === 1 ? 'DeviceGray' : 'DeviceRGB'))
        if (down && maskNum >= 0 && !masks.has(maskNum)) {
          scaleMask(doc, sm, nw, nh)
          masks.set(maskNum, size)
        }
        if (down) downsampled++
        else if (jpeg) recompressed++
        if (gray) grayed++
      } finally {
        if (pm !== full) pm.destroy()
        base.destroy()
      }
    } finally {
      full.destroy()
      image.destroy()
    }
  }
  onImage?.(images.size, images.size)
  return { downsampled, recompressed, grayed, skipped }
}

/** Scales a soft mask to `w`×`h` (grey, written uncompressed: Flate on save). */
function scaleMask(doc: Mupdf.PDFDocument, sm: Mupdf.PDFObject, w: number, h: number): void {
  const M = mupdfModule()
  const mask = doc.loadImage(sm)
  try {
    const pm = drawScaled(mask, M.ColorSpace.DeviceGray, w, h)
    try {
      sm.writeStream(new Uint8Array(pm.getPixels()))
    } finally {
      pm.destroy()
    }
  } finally {
    mask.destroy()
  }
  sm.delete('Filter')
  sm.delete('DecodeParms')
  sm.delete('Decode')
  sm.put('Width', w)
  sm.put('Height', h)
  sm.put('BitsPerComponent', 8)
  sm.put('ColorSpace', doc.newName('DeviceGray'))
}
