import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { FIGURE_BLOCK } from '../../scripts/fixtures/compare'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { extractLines } from '../../src/engine/text/text'
import { fixture } from '../support/fixtures'

// M15 spike S70: what the comparison relies on.
// - Rendering is deterministic: the same page from two openings gives the
//   same pixels, so "no change" really is zero difference.
// - The fixtures' figure pages differ only inside the block.
// - Costs on 100 pages: page text, and two 96 dpi renders plus a cell diff.

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const SCALE = 96 / 72
const open = (bytes: Uint8Array): Mupdf.Document => mupdf.Document.openDocument(bytes, 'application/pdf')

function render(doc: Mupdf.Document, i: number): Mupdf.Pixmap {
  const page = doc.loadPage(i)
  try {
    return page.toPixmap(mupdf.Matrix.scale(SCALE, SCALE), mupdf.ColorSpace.DeviceRGB, false, true)
  } finally {
    page.destroy()
  }
}

/** The bounding box (pixels) of where two same-size renders differ by more than `min`, or null. */
function diffBox(a: Mupdf.Pixmap, b: Mupdf.Pixmap, min = 0): [number, number, number, number] | null {
  const w = a.getWidth()
  const h = a.getHeight()
  const pa = a.getPixels()
  const pb = b.getPixels()
  let box: [number, number, number, number] | null = null
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3
      const d = Math.max(
        Math.abs((pa[i] ?? 0) - (pb[i] ?? 0)),
        Math.abs((pa[i + 1] ?? 0) - (pb[i + 1] ?? 0)),
        Math.abs((pa[i + 2] ?? 0) - (pb[i + 2] ?? 0))
      )
      if (d <= min) continue
      box = box
        ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)]
        : [x, y, x + 1, y + 1]
    }
  return box
}

describe('M15 spikes', () => {
  it('S70 rendering is deterministic; the figure pages differ only in the block', () => {
    const oldBytes = fixture('compareOld').bytes()
    const one = open(oldBytes)
    const two = open(oldBytes)
    const neu = open(fixture('compareNew').bytes())
    try {
      for (let i = 0; i < one.countPages(); i++) {
        const a = render(one, i)
        const b = render(two, i)
        expect(diffBox(a, b)).toBeNull()
        a.destroy()
        b.destroy()
      }
      const a = render(one, 4)
      const b = render(neu, 5)
      // Strong differences only: the new page also has a faint patch (M15 slider test).
      const box = diffBox(a, b, 64)
      a.destroy()
      b.destroy()
      expect(box).not.toBeNull()
      const want = FIGURE_BLOCK.map((v) => v * SCALE)
      log('figure diff px', box, 'block px', want)
      // Within a pixel of the block (anti-aliased edges).
      box?.forEach((v, i) => {
        expect(Math.abs(v - (want[i] ?? 0))).toBeLessThanOrEqual(1)
      })
      // The scan pages match exactly, and carry no text.
      const s = render(one, 6)
      const t = render(neu, 6)
      expect(diffBox(s, t)).toBeNull()
      s.destroy()
      t.destroy()
      expect(extractLines(one.loadPage(6))).toEqual([])
    } finally {
      one.destroy()
      two.destroy()
      neu.destroy()
    }
  })

  it('S70 costs on 100 pages: text, and two renders plus a 4 px cell diff', () => {
    const doc = open(fixture('pages500').bytes())
    try {
      let t = performance.now()
      let words = 0
      for (let i = 0; i < 100; i++) {
        const page = doc.loadPage(i)
        for (const l of extractLines(page)) words += l.text.split(/\s+/).filter(Boolean).length
        page.destroy()
      }
      const textMs = performance.now() - t
      t = performance.now()
      let cells = 0
      for (let i = 0; i < 100; i++) {
        const a = render(doc, i)
        const b = render(doc, (i + 1) % 100)
        const w = a.getWidth()
        const h = a.getHeight()
        const pa = a.getPixels()
        const pb = b.getPixels()
        const cw = Math.ceil(w / 4)
        const grid = new Uint8Array(cw * Math.ceil(h / 4))
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const i3 = (y * w + x) * 3
            const d = Math.max(
              Math.abs((pa[i3] ?? 0) - (pb[i3] ?? 0)),
              Math.abs((pa[i3 + 1] ?? 0) - (pb[i3 + 1] ?? 0)),
              Math.abs((pa[i3 + 2] ?? 0) - (pb[i3 + 2] ?? 0))
            )
            const c = (y >> 2) * cw + (x >> 2)
            if (d > (grid[c] ?? 0)) grid[c] = d
          }
        cells += grid.length
        a.destroy()
        b.destroy()
      }
      const visualMs = performance.now() - t
      log('100 pages', {
        words,
        textMs: Math.round(textMs),
        visualMs: Math.round(visualMs),
        cellsPerPage: cells / 100
      })
      expect(words).toBeGreaterThan(30_000)
    } finally {
      doc.destroy()
    }
  }, 120_000)
})
