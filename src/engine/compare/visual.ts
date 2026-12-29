import { CELL_PX } from '@shared/compare/compare'

export interface Rgb {
  readonly width: number
  readonly height: number
  /** 3 bytes per pixel, rows top to bottom. */
  readonly pixels: Uint8Array | Uint8ClampedArray
}

/**
 * The largest per-channel difference in each CELL_PX square of two renders,
 * laid over each other at their top-left corners. Where one is smaller, the
 * missing part counts as white paper (a page-size change is reported apart).
 */
export function cellDiff(a: Rgb, b: Rgb): { cols: number; rows: number; cells: Uint8Array; max: number } {
  const w = Math.max(a.width, b.width)
  const h = Math.max(a.height, b.height)
  const cols = Math.ceil(w / CELL_PX)
  const rows = Math.ceil(h / CELL_PX)
  const cells = new Uint8Array(cols * rows)
  let max = 0
  const mark = (x: number, y: number, d: number): void => {
    const k = ((y / CELL_PX) | 0) * cols + ((x / CELL_PX) | 0)
    if (d > (cells[k] ?? 0)) cells[k] = d
    if (d > max) max = d
  }
  const pa = a.pixels
  const pb = b.pixels
  const ow = Math.min(a.width, b.width)
  const oh = Math.min(a.height, b.height)
  const rowBytes = ow * 3
  // Where both have pixels: rows that match byte for byte are skipped whole.
  for (let y = 0; y < oh; y++) {
    const ra = y * a.width * 3
    const rb = y * b.width * 3
    let same = true
    for (let i = 0; i < rowBytes; i++)
      if (pa[ra + i] !== pb[rb + i]) {
        same = false
        break
      }
    if (same) continue
    for (let x = 0; x < ow; x++) {
      const ia = ra + x * 3
      const ib = rb + x * 3
      const d = Math.max(
        Math.abs((pa[ia] ?? 0) - (pb[ib] ?? 0)),
        Math.abs((pa[ia + 1] ?? 0) - (pb[ib + 1] ?? 0)),
        Math.abs((pa[ia + 2] ?? 0) - (pb[ib + 2] ?? 0))
      )
      if (d > 0) mark(x, y, d)
    }
  }
  // Where only one has pixels: against white paper.
  for (const img of [a, b])
    for (let y = 0; y < img.height; y++)
      for (let x = y < oh ? ow : 0; x < img.width; x++) {
        const i = (y * img.width + x) * 3
        const d = 255 - Math.min(img.pixels[i] ?? 255, img.pixels[i + 1] ?? 255, img.pixels[i + 2] ?? 255)
        if (d > 0) mark(x, y, d)
      }
  return { cols, rows, cells, max }
}

/** A THUMB × THUMB grey fingerprint (box-averaged) of an RGB render. */
export function greyThumb(img: Rgb, size: number): Uint8Array {
  const out = new Uint8Array(size * size)
  for (let ty = 0; ty < size; ty++)
    for (let tx = 0; tx < size; tx++) {
      const x0 = Math.floor((tx * img.width) / size)
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * img.width) / size))
      const y0 = Math.floor((ty * img.height) / size)
      const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * img.height) / size))
      let sum = 0
      let n = 0
      for (let y = y0; y < y1 && y < img.height; y++)
        for (let x = x0; x < x1 && x < img.width; x++) {
          const i = (y * img.width + x) * 3
          sum += ((img.pixels[i] ?? 0) + (img.pixels[i + 1] ?? 0) + (img.pixels[i + 2] ?? 0)) / 3
          n++
        }
      out[ty * size + tx] = n ? Math.round(sum / n) : 255
    }
  return out
}
