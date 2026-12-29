import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import {
  pageRectToPixels,
  pixelToPage,
  pageToPixel,
  quadBounds,
  transformRect,
  type Rect,
  type ViewRotation
} from '../../src/shared/geometry'
import { fixture } from '../support/fixtures'
import { openPdf } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const MARKER = 'TOP-LEFT MARKER'

/** Dark-pixel fraction inside `rect` (bitmap pixels) of an RGBA render. */
function darkFraction(px: Uint8ClampedArray, w: number, h: number, [x0, y0, x1, y1]: Rect): number {
  let dark = 0
  let total = 0
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) {
      const i = (y * w + x) * 4
      total++
      if ((px[i] ?? 255) + (px[i + 1] ?? 255) + (px[i + 2] ?? 255) < 300) dark++
    }
  }
  return total === 0 ? 0 : dark / total
}

describe('S7 coordinate spaces', () => {
  it('records page bounds, transforms and raw boxes per page (for DECISIONS.md)', () => {
    const doc = openPdf(mupdf, fixture('rotatedCropped').bytes())
    const rows: string[] = []
    for (let i = 0; i < doc.countPages(); i++) {
      const page = doc.loadPage(i)
      const obj = doc.findPage(i)
      rows.push(
        `p${i} rotate=${obj.get('Rotate').toString()} media=${obj.get('MediaBox').toString()} crop=${obj.get('CropBox').toString()} ` +
          `getBounds=${JSON.stringify(page.getBounds())} getTransform=${JSON.stringify(page.getTransform().map((v) => Math.round(v * 1000) / 1000))}`
      )
    }
    console.log('[S7]\n' + rows.join('\n'))
    // Bounds always start at the origin: page space is relative to the visible (crop) box.
    for (let i = 0; i < doc.countPages(); i++) {
      const [x0, y0] = doc.loadPage(i).getBounds()
      expect([x0, y0]).toEqual([0, 0])
    }
    // /Rotate is applied: rotated Letter pages are landscape in page space.
    expect(doc.loadPage(1).getBounds()).toEqual([0, 0, 792, 612])
    // CropBox [50 40 562 752] → 512 × 712.
    expect(doc.loadPage(4).getBounds()).toEqual([0, 0, 512, 712])
    // Offset MediaBox [100 100 712 892] → 612 × 792 at the origin.
    expect(doc.loadPage(5).getBounds()).toEqual([0, 0, 612, 792])
  })

  it.each([0, 90, 180, 270] as ViewRotation[])(
    'structured-text quads + shared geometry land on the rendered glyphs (view rotation %i)',
    (viewRotation) => {
      const engine = new Engine(mupdf)
      const bytes = fixture('rotatedCropped').bytes()
      const opened = engine.open('d', bytes)
      if (!opened.ok) throw new Error(opened.error.code)
      const doc = openPdf(mupdf, bytes)
      const scale = 1.5
      for (let i = 0; i < doc.countPages(); i++) {
        const page = doc.loadPage(i)
        const quads = page.search(MARKER, '')[0]
        const firstQuad = quads?.[0]
        if (!firstQuad) throw new Error(`marker not found on page ${i}`)
        const textRect = quadBounds(firstQuad)
        const r = engine.renderPage('d', i, scale, viewRotation)
        if (!r.ok) throw new Error(r.error.code)
        const view = { pageBounds: page.getBounds(), scale, rotation: viewRotation }
        const px = pageRectToPixels(textRect, view)
        // Glyphs are inside the mapped rect...
        expect(darkFraction(r.value.pixels, r.value.width, r.value.height, px), `page ${i}`).toBeGreaterThan(
          0.08
        )
        // ...and a same-size area at the (blank) page centre is empty.
        const [, , pw, ph] = page.getBounds()
        const tw = textRect[2] - textRect[0]
        const th = textRect[3] - textRect[1]
        const centre: Rect = [(pw - tw) / 2, (ph - th) / 2, (pw + tw) / 2, (ph + th) / 2]
        const off = pageRectToPixels(centre, view)
        expect(
          darkFraction(r.value.pixels, r.value.width, r.value.height, off),
          `page ${i} off`
        ).toBeLessThan(0.02)
      }
    }
  )

  it('annotation rects/quads and link bounds use the same page space as search', () => {
    const doc = openPdf(mupdf, fixture('rotatedCropped').bytes())
    for (const i of [1, 4, 5, 6]) {
      const page = doc.loadPage(i)
      const quads = page.search(MARKER, '')[0] ?? []
      const hl = page.createAnnotation('Highlight')
      hl.setQuadPoints(quads)
      hl.update()
      const [q] = hl.getQuadPoints()
      expect(q?.map((v) => Math.round(v))).toEqual(quads[0]?.map((v) => Math.round(v)))
      const textRect = quadBounds(quads[0] ?? [0, 0, 0, 0, 0, 0, 0, 0])
      // Markup annotations have no settable Rect (getRect throws); getBounds is the rect.
      expect(hl.hasRect()).toBe(false)
      const annRect = hl.getBounds()
      expect(annRect[0]).toBeLessThanOrEqual(textRect[0] + 0.5)
      expect(annRect[2]).toBeGreaterThanOrEqual(textRect[2] - 0.5)

      const rect: Mupdf.Rect = [10, 20, 110, 60]
      const link = page.createLink(rect, 'https://example.com')
      expect(link.getBounds().map(Math.round)).toEqual(rect)

      // Raw /Rect is PDF user space: getTransform() maps it to page space.
      const raw = hl.getObject().get('Rect').asJS() as Rect
      const mapped = transformRect(raw, page.getTransform())
      expect(mapped.map(Math.round)).toEqual(annRect.map(Math.round))
    }
  })

  it('setPageBox takes MuPDF page space, not PDF user space', () => {
    const doc = openPdf(mupdf, fixture('rotatedCropped').bytes())
    const page = doc.loadPage(1) // /Rotate 90, MediaBox 612 × 792
    page.setPageBox('CropBox', [0, 0, 396, 306]) // top-left quarter of the 792 × 612 page-space view
    const raw = doc.findPage(1).get('CropBox').asJS() as number[]
    console.log(`[S7] setPageBox page-space [0 0 396 306] on /Rotate 90 → raw CropBox ${JSON.stringify(raw)}`)
    expect(doc.loadPage(1).getBounds()).toEqual([0, 0, 396, 306])
  })

  it('pixel ↔ page round-trips for every rotation', () => {
    for (const rotation of [0, 90, 180, 270] as ViewRotation[]) {
      const view = { pageBounds: [0, 0, 612, 792] as Rect, scale: 2.25, rotation }
      const p = [123.5, 456.25] as const
      const back = pixelToPage(pageToPixel(p, view), view)
      expect(back[0]).toBeCloseTo(p[0], 9)
      expect(back[1]).toBeCloseTo(p[1], 9)
    }
  })
})
