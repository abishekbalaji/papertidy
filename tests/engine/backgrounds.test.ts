import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { addBackground, addWatermark, removeDecorations } from '../../src/engine/content/decorations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  new Engine(mupdf)
})

const cream = (r: number, g: number, b: number): boolean =>
  r > 240 && g > 225 && g < 245 && b > 180 && b < 215
const dark = (r: number, g: number, b: number): boolean => r < 90 && g < 90 && b < 90

describe('backgrounds (M8)', () => {
  it('a colour under the content: the page is coloured edge to edge, the text still shows', () => {
    const doc = new mupdf.PDFDocument(fixture('simple').bytes())
    const before = renderRgb(mupdf, doc.loadPage(0))
    expect(
      addBackground(
        doc,
        { content: { kind: 'color', color: [1, 0.92, 0.78] }, opacity: 1, pages: null, replace: true },
        undefined
      )
    ).toBe(2)
    const img = renderRgb(mupdf, doc.loadPage(0))
    const all = img.w * img.h
    // Everything that was white is cream now; the text is as dark as before.
    expect(countInRect(img, [0, 0, 612, 792], cream).hits).toBeGreaterThan(all * 0.95)
    expect(countInRect(img, [0, 0, 612, 792], dark).hits).toBe(
      countInRect(before, [0, 0, 612, 792], dark).hits
    )
    saveForInterop('m8-background.pdf', doc.saveToBuffer('garbage,compress').asUint8Array().slice())
  })

  it('covers rotated and cropped pages too; replace keeps one; removing it restores the pages exactly', () => {
    const doc = new mupdf.PDFDocument(fixture('rotatedCropped').bytes())
    const before = Array.from({ length: doc.countPages() }, (_, p) => renderRgb(mupdf, doc.loadPage(p)))
    addBackground(
      doc,
      { content: { kind: 'color', color: [0, 0, 1] }, opacity: 1, pages: null, replace: true },
      undefined
    )
    addBackground(
      doc,
      { content: { kind: 'color', color: [1, 0.92, 0.78] }, opacity: 1, pages: null, replace: true },
      undefined
    )
    for (let p = 0; p < doc.countPages(); p++) {
      const img = renderRgb(mupdf, doc.loadPage(p))
      // Corners of the page as shown are cream (not blue: replaced).
      for (const [x, y] of [
        [1, 1],
        [img.w - 2, img.h - 2]
      ] as const)
        expect(countInRect(img, [x, y, x + 1, y + 1], cream).hits, `page ${p}`).toBe(1)
    }
    expect(removeDecorations(doc, 'Background')).toBe(doc.countPages())
    for (let p = 0; p < doc.countPages(); p++) {
      const img = renderRgb(mupdf, doc.loadPage(p))
      let differ = 0
      for (let i = 0; i < img.px.length; i++) if (img.px[i] !== before[p]?.px[i]) differ++
      expect(differ, `page ${p}`).toBe(0)
    }
  })

  it('a watermark behind the content stays over a background, whichever was added first', () => {
    const red = (r: number, g: number, b: number): boolean => r > 200 && g < 120 && b < 120
    for (const order of ['background first', 'watermark first'] as const) {
      const doc = new mupdf.PDFDocument(fixture('simple').bytes())
      const bg = (): void => {
        addBackground(
          doc,
          { content: { kind: 'color', color: [1, 0.92, 0.78] }, opacity: 1, pages: null, replace: true },
          undefined
        )
      }
      const wm = (): void => {
        addWatermark(
          doc,
          {
            content: {
              kind: 'text',
              text: 'WM',
              font: { kind: 'standard', name: 'Helvetica-Bold' },
              size: 120,
              color: [0.9, 0.1, 0.1]
            },
            opacity: 1,
            rotation: 0,
            anchor: 'center',
            offset: [0, 0],
            behind: true,
            pages: null,
            replace: true
          },
          undefined,
          undefined
        )
      }
      if (order === 'background first') {
        bg()
        wm()
      } else {
        wm()
        bg()
      }
      expect(
        countInRect(renderRgb(mupdf, doc.loadPage(0)), [200, 330, 420, 460], red).hits,
        order
      ).toBeGreaterThan(3000)
    }
  })

  it('a picture fitted inside the page keeps its proportions, centred', () => {
    const doc = new mupdf.PDFDocument(fixture('simple').bytes())
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 20, 10], false)
    const px = pm.getPixels()
    for (let i = 0; i < 200; i++) px.set([20, 160, 20], i * 3)
    addBackground(
      doc,
      { content: { kind: 'image', mode: 'fit' }, opacity: 1, pages: [0], replace: true },
      pm.asPNG().slice()
    )
    const img = renderRgb(mupdf, doc.loadPage(0))
    const green = (r: number, g: number, b: number): boolean => g > 140 && r < 60 && b < 60
    // 612 wide, 306 high, centred: y 243..549.
    expect(countInRect(img, [0, 250, 612, 540], green).hits).toBeGreaterThan(612 * 290 * 0.9)
    expect(countInRect(img, [0, 0, 612, 235], green).hits).toBe(0)
    expect(countInRect(img, [0, 560, 612, 792], green).hits).toBe(0)
  })
})
