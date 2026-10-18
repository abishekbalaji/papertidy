import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import type { MupdfModule } from '../../src/engine/engine'

export const SPIKE_OUT_DIR = join(GENERATED_DIR, 'spikes')

/** Saves a spike's output PDF for the owner's manual interop check (Acrobat, Preview, Chrome). */
export function saveForInterop(name: string, bytes: Uint8Array): string {
  mkdirSync(SPIKE_OUT_DIR, { recursive: true })
  const path = join(SPIKE_OUT_DIR, name)
  writeFileSync(path, bytes)
  return path
}

export function openPdf(mupdf: MupdfModule, bytes: Uint8Array): Mupdf.PDFDocument {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  return doc
}

export function save(doc: Mupdf.PDFDocument, options: string): Uint8Array {
  return doc.saveToBuffer(options).asUint8Array().slice()
}

export function contains(haystack: Uint8Array, needle: string): boolean {
  return Buffer.from(haystack.buffer, haystack.byteOffset, haystack.byteLength).includes(
    Buffer.from(needle, 'latin1')
  )
}

/** Renders at scale 1 in page space; returns RGB pixels and the pixmap origin. */
export function renderRgb(
  mupdf: MupdfModule,
  page: Mupdf.Page,
  opts: { annots?: boolean; scale?: number } = {}
): { px: Uint8ClampedArray; w: number; h: number; x0: number; y0: number; n: number } {
  const s = opts.scale ?? 1
  const m = mupdf.Matrix.scale(s, s)
  if (opts.annots === false) {
    const bbox = mupdf.Rect.transform(page.getBounds(), m)
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, bbox, false)
    pm.clear(255)
    const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, pm)
    page.runPageContents(dev, m)
    dev.close()
    return {
      px: new Uint8ClampedArray(pm.getPixels()),
      w: pm.getWidth(),
      h: pm.getHeight(),
      x0: pm.getX(),
      y0: pm.getY(),
      n: 3
    }
  }
  const pm = page.toPixmap(m, mupdf.ColorSpace.DeviceRGB, false, true)
  return {
    px: new Uint8ClampedArray(pm.getPixels()),
    w: pm.getWidth(),
    h: pm.getHeight(),
    x0: pm.getX(),
    y0: pm.getY(),
    n: 3
  }
}

/** Counts pixels in `rect` (page space, scale 1) that satisfy `pred`. */
export function countInRect(
  img: ReturnType<typeof renderRgb>,
  rect: readonly number[],
  pred: (r: number, g: number, b: number) => boolean
): { hits: number; total: number } {
  const [rx0 = 0, ry0 = 0, rx1 = 0, ry1 = 0] = rect
  let hits = 0
  let total = 0
  for (let y = Math.ceil(ry0 - img.y0); y < Math.floor(ry1 - img.y0); y++) {
    for (let x = Math.ceil(rx0 - img.x0); x < Math.floor(rx1 - img.x0); x++) {
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue
      const i = (y * img.w + x) * img.n
      total++
      if (pred(img.px[i] ?? 0, img.px[i + 1] ?? 0, img.px[i + 2] ?? 0)) hits++
    }
  }
  return { hits, total }
}

export const isDark = (r: number, g: number, b: number): boolean => r + g + b < 200
export const isWhite = (r: number, g: number, b: number): boolean => r > 245 && g > 245 && b > 245
