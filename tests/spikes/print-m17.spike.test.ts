import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { PRINT_MIX } from '../../scripts/fixtures/print'
import { LAYER_BLOCKS } from '../../scripts/fixtures/structure'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf } from './helpers'

// M17 spike S74 (engine): pages as vector SVG for printing.
// - MuPDF's SVG writer (in the WASM) with text as outlines.
// - Print rules by hand: the vector path renders with View usage, so
//   annotations are run one by one by their Print flag, and print layer
//   states come from rewriting the (throwaway) document's layer config.
// - Raster for comparison: toPixmap with "Print" usage.
// S75 (Electron: sheets of SVG through Chromium's print pipeline) is
// tests/e2e/print-spike.spec.ts.

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const PRINT = 4
const HIDDEN = 2

/** One page as SVG: its content, then the annotations that print. */
function pageSvg(page: Mupdf.PDFPage, opts: { annots: boolean; options?: string }): string {
  const buf = new mupdf.Buffer()
  const w = new mupdf.DocumentWriter(buf, 'svg', opts.options ?? 'text=path')
  const dev = w.beginPage(page.getBounds())
  page.runPageContents(dev, mupdf.Matrix.identity)
  if (opts.annots)
    for (const a of [...page.getAnnotations(), ...page.getWidgets()]) {
      const f = a.getFlags()
      if (f & PRINT && !(f & HIDDEN)) a.run(dev, mupdf.Matrix.identity)
    }
  w.endPage()
  w.close()
  return buf.asString()
}

describe('M17 spike S74', () => {
  it('SVG with text as outlines; the page size; print flags by hand', () => {
    const doc = openPdf(mupdf, fixture('printMix').bytes())
    try {
      const page = doc.loadPage(0)
      const svg = pageSvg(page, { annots: true })
      log('svg head', svg.slice(0, 300))
      expect(svg).toContain('<svg')
      expect(svg).not.toMatch(/<text[\s>]/)
      expect(svg).toMatch(/width="612(pt)?"/)
      const flags = [...page.getAnnotations(), ...page.getWidgets()].map((a) => [a.getType(), a.getFlags()])
      log('annotation flags', flags)
      const withText = pageSvg(page, { annots: false, options: 'text=text' })
      log('sizes', { paths: svg.length, textMode: withText.length })
      page.destroy()
    } finally {
      doc.destroy()
    }
  })

  it('raster with "Print" usage leaves out the no-Print note; "View" draws it', () => {
    const doc = openPdf(mupdf, fixture('printMix').bytes())
    try {
      const page = doc.loadPage(0)
      const [x0, y0, x1, y1] = PRINT_MIX.note
      const at = (usage: string): number[] => {
        const pm = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true, usage)
        const i = (Math.round((y0 + y1) / 2) * pm.getWidth() + Math.round((x0 + x1) / 2)) * 3
        const px = pm.getPixels()
        const out = [px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0]
        pm.destroy()
        return out
      }
      log('note pixel view', at('View'), 'print', at('Print'))
      expect(at('Print')).toEqual([255, 255, 255])
      expect(at('View')).not.toEqual([255, 255, 255])
      page.destroy()
    } finally {
      doc.destroy()
    }
  })

  it('print layer states by rewriting the layer config: View renders then match Print', () => {
    const doc = openPdf(mupdf, fixture('layers').bytes())
    try {
      const props = doc.getTrailer().get('Root').get('OCProperties')
      const ocgs = props.get('OCGs')
      const byName = (n: string): Mupdf.PDFObject => {
        for (let i = 0; i < ocgs.length; i++) if (ocgs.get(i).get('Name').asString() === n) return ocgs.get(i)
        throw new Error(n)
      }
      // Print: Base and Print only on; Notes and Locked off.
      const on = doc.newArray()
      on.push(byName('Base'))
      on.push(byName('Print only'))
      const off = doc.newArray()
      off.push(byName('Notes'))
      off.push(byName('Locked'))
      const d = props.get('D')
      d.put('ON', on)
      d.put('OFF', off)
      d.delete('AS')
      d.delete('Locked')
      // The OCGs' own usage (ViewState OFF) still hides a layer under View: drop it too.
      for (let i = 0; i < ocgs.length; i++) ocgs.get(i).delete('Usage')
      // MuPDF reads the config when the document opens: reopen.
      const again = openPdf(mupdf, doc.saveToBuffer('').asUint8Array().slice())
      const page = again.loadPage(0)
      const pm = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true, 'View')
      const px = pm.getPixels()
      const shown = Object.fromEntries(
        Object.entries(LAYER_BLOCKS).map(([n, [a, b, c, e]]) => {
          const i = (Math.round((b + e) / 2) * pm.getWidth() + Math.round((a + c) / 2)) * 3
          return [n, !(px[i] === 255 && px[i + 1] === 255 && px[i + 2] === 255)]
        })
      )
      log('after rewrite, View shows', shown)
      expect(shown).toEqual({ Base: true, Notes: false, 'Print only': true, Locked: false })
      pm.destroy()
      page.destroy()
      again.destroy()
    } finally {
      doc.destroy()
    }
  })

  it('costs on 100 pages: SVG vs 300 dpi PNG', () => {
    const doc = openPdf(mupdf, fixture('pages500').bytes())
    try {
      let t = performance.now()
      let svgBytes = 0
      for (let i = 0; i < 100; i++) {
        const p = doc.loadPage(i)
        svgBytes += pageSvg(p, { annots: true }).length
        p.destroy()
      }
      const svgMs = performance.now() - t
      t = performance.now()
      let pngBytes = 0
      for (let i = 0; i < 100; i++) {
        const p = doc.loadPage(i)
        const pm = p.toPixmap(
          mupdf.Matrix.scale(300 / 72, 300 / 72),
          mupdf.ColorSpace.DeviceGray,
          false,
          true,
          'Print'
        )
        pngBytes += pm.asPNG().length
        pm.destroy()
        p.destroy()
      }
      const pngMs = performance.now() - t
      log('100 pages', {
        svgMs: Math.round(svgMs),
        svgMB: Math.round(svgBytes / 1e5) / 10,
        png300Ms: Math.round(pngMs),
        png300MB: Math.round(pngBytes / 1e5) / 10
      })
    } finally {
      doc.destroy()
    }
  }, 120_000)
})

/**
 * A device in front of another that turns every colour to gray (paths, text,
 * image masks, groups) and every image to a gray image. Shadings pass
 * through unchanged.
 */
function grayDevice(target: Mupdf.Device): Mupdf.Device {
  const G = mupdf.ColorSpace.DeviceGray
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
    const g = pm.convertToColorSpace(G, true)
    const mask = img.getMask()
    return mask ? new mupdf.Image(g, mask) : new mupdf.Image(g)
  }
  return new mupdf.Device({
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

describe('M17 spike S74: grayscale while staying vector', () => {
  it('a gray device in front of the SVG writer: gray fills, gray images', () => {
    // A page with a red block, a yellow highlight and a colour image.
    const doc = openPdf(mupdf, fixture('printMix').bytes())
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 32, 32], false)
    pm.clear(0)
    const px = pm.getPixels()
    for (let i = 0; i < px.length; i += 3) px[i] = 255
    const img = doc.addImage(new mupdf.Image(pm))
    const page = doc.loadPage(0)
    const res = page.getObject().get('Resources')
    if (!res.get('XObject').isDictionary()) res.put('XObject', doc.newDictionary())
    res.get('XObject').put('ImRed', img)
    const contents = page.getObject().get('Contents')
    const add = doc.addStream('q 1 0 0 rg 400 600 80 40 re f Q q 64 0 0 64 300 600 cm /ImRed Do Q', {})
    const arr = doc.newArray()
    arr.push(contents)
    arr.push(add)
    page.getObject().put('Contents', arr)
    const fresh = openPdf(mupdf, doc.saveToBuffer('').asUint8Array().slice())
    const p = fresh.loadPage(0)
    const buf = new mupdf.Buffer()
    const w = new mupdf.DocumentWriter(buf, 'svg', 'text=path')
    const dev = w.beginPage(p.getBounds())
    const g = grayDevice(dev)
    p.run(g, mupdf.Matrix.identity)
    g.close()
    w.endPage()
    w.close()
    const svg = buf.asString()
    const colours = [
      ...new Set([...svg.matchAll(/(?:fill|stroke)="#([0-9a-f]{6})"/gi)].map((m) => m[1]?.toLowerCase()))
    ]
    log('colours used', colours)
    // Gray to within a step (MuPDF's colour-managed gray to RGB: "4c4d4c").
    for (const c of colours) {
      const [r, gg, b] = [0, 2, 4].map((i) => parseInt(c?.slice(i, i + 2) ?? '0', 16))
      expect(Math.max(r ?? 0, gg ?? 0, b ?? 0) - Math.min(r ?? 0, gg ?? 0, b ?? 0)).toBeLessThanOrEqual(2)
    }
    // (The base64 is broken into lines.)
    const images = [...svg.matchAll(/data:image\/(png|jpeg);base64,([^"]+)"/g)]
    log('images', images.length)
    expect(images.length).toBeGreaterThan(0)
    for (const m of images) {
      const im = new mupdf.Image(Buffer.from((m[2] ?? '').replace(/\s+/g, ''), 'base64'))
      expect(im.getColorSpace()?.isGray()).toBe(true)
    }
    p.destroy()
    fresh.destroy()
    doc.destroy()
  })
})
