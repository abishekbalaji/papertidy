import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { PRINT_MIX } from '../../scripts/fixtures/print'
import { LAYER_BLOCKS } from '../../scripts/fixtures/structure'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { readLayers, writePrintLayerConfig } from '../../src/engine/structure/layers'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { printPage, type PageOptions } from '../../src/engine/pages/print'
import type { PrintedPage } from '../../src/shared/pages/print'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const open = (bytes: Uint8Array): Mupdf.PDFDocument => {
  const d = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!d) throw new Error('pdf')
  return d
}

const ALL: PageOptions = { annotations: true, forms: true, grayscale: false, dpi: null }

function printed(doc: Mupdf.PDFDocument, i: number, o: Partial<PageOptions>): PrintedPage {
  const p = doc.loadPage(i)
  try {
    return printPage(p, { ...ALL, ...o })
  } finally {
    p.destroy()
  }
}

/** The colour at the centre of `r` (page space) in a 72 dpi picture of the page. */
function colourAt(out: PrintedPage, r: readonly number[]): number[] {
  if (out.kind !== 'png') throw new Error('png')
  const pm = new mupdf.Image(out.png).toPixmap()
  const n = pm.getNumberOfComponents()
  const x = Math.round(((r[0] ?? 0) + (r[2] ?? 0)) / 2)
  const y = Math.round(((r[1] ?? 0) + (r[3] ?? 0)) / 2)
  const px = pm.getPixels()
  const i = (y * pm.getWidth() + x) * n
  const c = Array.from({ length: n }, (_, k) => px[i + k] ?? 0)
  pm.destroy()
  return c
}

/** Is there any ink (non-white) inside `r`? */
function inked(out: PrintedPage, r: readonly number[]): boolean {
  if (out.kind !== 'png') throw new Error('png')
  const pm = new mupdf.Image(out.png).toPixmap()
  const n = pm.getNumberOfComponents()
  const px = pm.getPixels()
  let ink = false
  for (let y = Math.ceil(r[1] ?? 0); y < (r[3] ?? 0) && !ink; y++)
    for (let x = Math.ceil(r[0] ?? 0); x < (r[2] ?? 0); x++)
      if (
        Array.from({ length: n }, (_, k) => px[(y * pm.getWidth() + x) * n + k] ?? 255).some((v) => v < 200)
      ) {
        ink = true
        break
      }
  pm.destroy()
  return ink
}

describe('pages for printing (M17)', () => {
  it('vector: SVG with text as outlines, the page’s own size', () => {
    const doc = open(fixture('printMix').bytes())
    try {
      const out = printed(doc, 1, {})
      expect(out.kind).toBe('svg')
      if (out.kind !== 'svg') return
      expect(out.svg).toContain('<svg')
      expect(out.svg).not.toMatch(/<text[\s>]/)
      expect([Math.round(out.width), Math.round(out.height)]).toEqual([842, 595])
    } finally {
      doc.destroy()
    }
  })

  it('comments and form fields come and go with their options; a no-Print note never prints', () => {
    const doc = open(fixture('printMix').bytes())
    try {
      const on = printed(doc, 0, { dpi: 72 })
      expect(colourAt(on, PRINT_MIX.highlight)).toEqual([255, 255, 0])
      expect(colourAt(on, PRINT_MIX.note)).toEqual([255, 255, 255])
      expect(inked(on, PRINT_MIX.field)).toBe(true)
      const noComments = printed(doc, 0, { dpi: 72, annotations: false })
      expect(colourAt(noComments, PRINT_MIX.highlight)).not.toEqual([255, 255, 0])
      expect(inked(noComments, PRINT_MIX.field)).toBe(true)
      const noFields = printed(doc, 0, { dpi: 72, forms: false })
      expect(inked(noFields, PRINT_MIX.field)).toBe(false)
      expect(colourAt(noFields, PRINT_MIX.highlight)).toEqual([255, 255, 0])
    } finally {
      doc.destroy()
    }
  })

  it('pictures at the asked resolution; grayscale is gray (pictures and vector)', () => {
    const doc = open(fixture('printMix').bytes())
    try {
      const out = printed(doc, 0, { dpi: 300 })
      if (out.kind !== 'png') throw new Error('png')
      const im = new mupdf.Image(out.png)
      expect([im.getWidth(), im.getHeight()]).toEqual([2550, 3300])
      const g = printed(doc, 0, { dpi: 72, grayscale: true })
      if (g.kind !== 'png') throw new Error('png')
      expect(new mupdf.Image(g.png).getColorSpace()?.isGray()).toBe(true)
      // The yellow highlight in gray (MuPDF's colour-managed conversion): light, not white.
      const level = colourAt(g, PRINT_MIX.highlight)[0] ?? 255
      expect(level).toBeGreaterThan(150)
      expect(level).toBeLessThan(253)
      const v = printed(doc, 0, { grayscale: true })
      if (v.kind !== 'svg') throw new Error('svg')
      const colours = [...v.svg.matchAll(/(?:fill|stroke)="#([0-9a-f]{6})"/gi)].map((m) => m[1] ?? '')
      expect(colours.length).toBeGreaterThan(0)
      for (const c of colours) {
        const [r, gg, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16))
        expect(Math.max(r ?? 0, gg ?? 0, b ?? 0) - Math.min(r ?? 0, gg ?? 0, b ?? 0)).toBeLessThanOrEqual(2)
      }
    } finally {
      doc.destroy()
    }
  })

  it('layers print as the Print toggles say, print-only layers included', () => {
    const doc = open(fixture('layers').bytes())
    const idx = (n: string): number => readLayers(doc).find((l) => l.name === n)?.index ?? -1
    // Defaults (no toggles): Base, Print only and Locked print; Notes doesn't.
    const states = new Map<number, boolean>()
    const run = (s: Map<number, boolean>): Record<string, boolean> => {
      const d = open(doc.saveToBuffer('').asUint8Array().slice())
      writePrintLayerConfig(d, s)
      const again = open(d.saveToBuffer('').asUint8Array().slice())
      const out = printed(again, 0, { dpi: 72 })
      d.destroy()
      again.destroy()
      return Object.fromEntries(Object.entries(LAYER_BLOCKS).map(([n, r]) => [n, inked(out, r)]))
    }
    try {
      expect(run(states)).toEqual({ Base: true, Notes: false, 'Print only': true, Locked: true })
      states.set(idx('Notes'), true)
      states.set(idx('Base'), false)
      expect(run(states)).toEqual({ Base: false, Notes: true, 'Print only': true, Locked: true })
    } finally {
      doc.destroy()
    }
  })
})
