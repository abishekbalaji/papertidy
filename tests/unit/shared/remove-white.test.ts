import { describe, expect, it } from 'vitest'
import {
  contentBounds,
  cropImage,
  paperColour,
  removeWhite,
  type RgbaImage
} from '../../../src/shared/signing/remove-white'

/** A deterministic pseudo-random sequence, so the noise is the same every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/**
 * S34: a phone photo of a signature, roughly: warm off-white paper with
 * ±10 noise and a slight shading, and a blue stroke 10 px thick across the
 * middle with 3 px soft edges.
 */
function photo(): RgbaImage {
  const w = 300
  const h = 120
  const data = new Uint8ClampedArray(w * h * 4)
  const rand = rng(7)
  const ink = [25, 35, 140]
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const shade = -12 * (x / w)
      const n = (rand() - 0.5) * 20
      const paper = [238 + shade + n, 234 + shade + n, 222 + shade + n]
      // Stroke rows 55..64 solid, 52..54 and 65..67 blended, between x 40 and 260.
      const d = y < 55 ? 55 - y : y > 64 ? y - 64 : 0
      const k = x >= 40 && x < 260 ? (d === 0 ? 1 : d <= 3 ? 1 - d / 4 : 0) : 0
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) data[i + c] = k * (ink[c] ?? 0) + (1 - k) * (paper[c] ?? 0)
      data[i + 3] = 255
    }
  return { width: w, height: h, data }
}

const alphaAt = (img: RgbaImage, x: number, y: number): number => img.data[(y * img.width + x) * 4 + 3] ?? -1
const rgbAt = (img: RgbaImage, x: number, y: number): number[] => {
  const i = (y * img.width + x) * 4
  return [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0]
}

describe('white-background removal (S34)', () => {
  it('measures the paper from the border, ignoring ink', () => {
    const p = paperColour(photo())
    expect(p.rgb[0]).toBeGreaterThan(225)
    expect(p.rgb[2]).toBeLessThan(225)
    expect(p.noise).toBeGreaterThan(2)
    expect(p.noise).toBeLessThan(10)
  })

  it('makes noisy, shaded paper transparent and keeps the ink opaque', () => {
    const out = removeWhite(photo())
    let paperLeft = 0
    let paperPixels = 0
    for (let y = 0; y < out.height; y++)
      for (let x = 0; x < out.width; x++) {
        if (y >= 48 && y <= 71 && x >= 36 && x < 264) continue
        paperPixels++
        if (alphaAt(out, x, y) > 0) paperLeft++
      }
    expect(paperLeft / paperPixels).toBeLessThan(0.002)
    for (const x of [40, 150, 259]) for (const y of [55, 60, 64]) expect(alphaAt(out, x, y)).toBe(255)
  })

  it('the soft edge is partly transparent, and its colour is the ink, not a white fringe', () => {
    const out = removeWhite(photo())
    const a = alphaAt(out, 150, 52)
    expect(a).toBeGreaterThan(40)
    expect(a).toBeLessThan(255)
    const [r, g, b] = rgbAt(out, 150, 52)
    expect(b).toBeGreaterThan((r ?? 0) + 40)
    expect(r).toBeLessThan(120)
    expect(g).toBeLessThan(130)
  })

  it('a higher threshold removes more; the input is not changed', () => {
    const src = photo()
    const copy = src.data.slice()
    const count = (img: RgbaImage): number => {
      let n = 0
      for (let i = 3; i < img.data.length; i += 4) if ((img.data[i] ?? 0) > 0) n++
      return n
    }
    expect(count(removeWhite(src, { threshold: 150 }))).toBeLessThan(count(removeWhite(src)))
    expect(src.data).toEqual(copy)
  })

  it('crops to the ink', () => {
    const out = removeWhite(photo())
    const box = contentBounds(out)
    expect(box).not.toBeNull()
    if (!box) return
    expect(box.x).toBeGreaterThanOrEqual(36)
    expect(box.x).toBeLessThanOrEqual(40)
    expect(box.x + box.width).toBeGreaterThanOrEqual(260)
    expect(box.y).toBeGreaterThanOrEqual(48)
    expect(box.y + box.height).toBeLessThanOrEqual(72)
    const c = cropImage(out, box)
    expect(c.width * c.height * 4).toBe(c.data.length)
    expect(alphaAt(c, 40 - box.x, 60 - box.y)).toBe(255)
  })

  it('a blank page has no content', () => {
    const blank: RgbaImage = { width: 20, height: 10, data: new Uint8ClampedArray(800).fill(250) }
    expect(contentBounds(removeWhite(blank))).toBeNull()
  })
})
