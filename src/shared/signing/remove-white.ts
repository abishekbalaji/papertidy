/**
 * Signature images (M7): make the paper of a photographed or scanned
 * signature transparent, so only the ink lands on the page.
 *
 * The paper's colour and noise are measured from the image's border. A pixel
 * is paper (alpha 0) when it is at most `threshold` darker than the paper,
 * ink (alpha 255) when it is `threshold + feather` darker or more, and in
 * between for the soft edge of a stroke. Edge pixels take the colour of the
 * solid ink, so strokes have no white fringe.
 */

export interface RgbaImage {
  width: number
  height: number
  /** RGBA, 4 bytes per pixel, rows top to bottom. */
  data: Uint8ClampedArray
}

export interface RemoveWhiteOptions {
  /** How much darker than the paper (0–255 luminance) still counts as paper. Raised to 3× the paper's noise. */
  threshold?: number
  /** The width of the soft edge, in luminance steps. */
  feather?: number
}

export const REMOVE_WHITE_DEFAULTS = { threshold: 24, feather: 40 } as const

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b

/** The paper: the median colour of the border pixels, and the spread of their luminance. */
export function paperColour(img: RgbaImage): { rgb: [number, number, number]; noise: number } {
  const { width: w, height: h, data } = img
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  const ls: number[] = []
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.03))
  const take = (x: number, y: number): void => {
    const i = (y * w + x) * 4
    const r = data[i] ?? 0
    const g = data[i + 1] ?? 0
    const b = data[i + 2] ?? 0
    rs.push(r)
    gs.push(g)
    bs.push(b)
    ls.push(luma(r, g, b))
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (x < band || y < band || x >= w - band || y >= h - band) take(x, y)
  const median = (a: number[]): number => {
    if (a.length === 0) return 255
    const s = [...a].sort((p, q) => p - q)
    return s[s.length >> 1] ?? 255
  }
  const m = median(ls)
  // The median absolute deviation, scaled to a standard deviation; ink touching the border doesn't skew it.
  const noise = 1.4826 * median(ls.map((l) => Math.abs(l - m)))
  return { rgb: [median(rs), median(gs), median(bs)], noise }
}

/** A new image with the paper made transparent (the input is not changed). */
export function removeWhite(img: RgbaImage, opts: RemoveWhiteOptions = {}): RgbaImage {
  const { width: w, height: h, data } = img
  const paper = paperColour(img)
  const [pr, pg, pb] = paper.rgb
  const paperL = luma(pr, pg, pb)
  const t0 = Math.max(opts.threshold ?? REMOVE_WHITE_DEFAULTS.threshold, 3 * paper.noise)
  const feather = Math.max(1, opts.feather ?? REMOVE_WHITE_DEFAULTS.feather)
  const coverage = (i: number): number =>
    Math.min(1, Math.max(0, (paperL - luma(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0) - t0) / feather))
  // The ink: the mean colour of the solid pixels (a signature is one ink). Edge pixels take it, so no paper shows through.
  const ink = [0, 0, 0]
  let solid = 0
  for (let i = 0; i < w * h * 4; i += 4)
    if (coverage(i) >= 1) {
      ink[0] = (ink[0] ?? 0) + (data[i] ?? 0)
      ink[1] = (ink[1] ?? 0) + (data[i + 1] ?? 0)
      ink[2] = (ink[2] ?? 0) + (data[i + 2] ?? 0)
      solid++
    }
  const [ir, ig, ib] = solid > 0 ? ink.map((c) => c / solid) : [0, 0, 0]
  const out = new Uint8ClampedArray(data.length)
  for (let i = 0; i < w * h * 4; i += 4) {
    const k = coverage(i)
    if (k <= 0) continue
    const solidPixel = k >= 1
    out[i] = solidPixel ? (data[i] ?? 0) : (ir ?? 0)
    out[i + 1] = solidPixel ? (data[i + 1] ?? 0) : (ig ?? 0)
    out[i + 2] = solidPixel ? (data[i + 2] ?? 0) : (ib ?? 0)
    out[i + 3] = Math.round(k * (data[i + 3] ?? 255))
  }
  return { width: w, height: h, data: out }
}

/** The smallest box holding every pixel with alpha above `min`, plus `pad`; null when there is none. */
export function contentBounds(
  img: RgbaImage,
  min = 8,
  pad = 2
): { x: number; y: number; width: number; height: number } | null {
  const { width: w, height: h, data } = img
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if ((data[(y * w + x) * 4 + 3] ?? 0) > min) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (x1 < 0) return null
  x0 = Math.max(0, x0 - pad)
  y0 = Math.max(0, y0 - pad)
  x1 = Math.min(w - 1, x1 + pad)
  y1 = Math.min(h - 1, y1 + pad)
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

/** A copy of part of an image. */
export function cropImage(
  img: RgbaImage,
  box: { x: number; y: number; width: number; height: number }
): RgbaImage {
  const out = new Uint8ClampedArray(box.width * box.height * 4)
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * img.width + box.x) * 4
    out.set(img.data.subarray(from, from + box.width * 4), y * box.width * 4)
  }
  return { width: box.width, height: box.height, data: out }
}
