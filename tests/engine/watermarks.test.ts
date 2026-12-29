import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { addWatermark, removeDecorations } from '../../src/engine/content/decorations'
import { listContentObjects } from '../../src/engine/content/content-objects'
import { readPageContent } from '../../src/engine/content/page-content'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { WatermarkSpec } from '../../src/shared/document/decorations'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  new Engine(mupdf)
})

const NOTO_BOLD = new Uint8Array(
  readFileSync(
    join(__dirname, '../../node_modules/@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf')
  )
)

const draft = (extra: Partial<WatermarkSpec> = {}): WatermarkSpec => ({
  content: {
    kind: 'text',
    text: 'DRAFT',
    font: { kind: 'standard', name: 'Helvetica-Bold' },
    size: 96,
    color: [0.85, 0.1, 0.1]
  },
  opacity: 0.4,
  rotation: 45,
  anchor: 'center',
  offset: [0, 0],
  behind: true,
  pages: null,
  replace: true,
  ...extra
})

const reddish = (r: number, g: number, b: number): boolean => r > 200 && r - g > 40 && r - b > 40
const open = (name: Parameters<typeof fixture>[0]): Mupdf => new mupdf.PDFDocument(fixture(name).bytes())
type Mupdf = InstanceType<MupdfModule['PDFDocument']>

function same(a: ReturnType<typeof renderRgb>, b: ReturnType<typeof renderRgb>): boolean {
  if (a.px.length !== b.px.length) return false
  for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) return false
  return true
}

describe('watermarks (M8)', () => {
  it('a turned, see-through text watermark on every page, in its own Watermark layer', () => {
    const doc = open('simple')
    expect(addWatermark(doc, draft(), undefined, undefined)).toBe(2)
    for (const p of [0, 1])
      expect(
        countInRect(renderRgb(mupdf, doc.loadPage(p)), [100, 200, 500, 600], reddish).hits,
        `page ${p}`
      ).toBeGreaterThan(3000)
    const ocgs = doc.getTrailer().get('Root', 'OCProperties', 'OCGs')
    expect(ocgs.length).toBe(1)
    expect(ocgs.get(0).get('Usage', 'PageElement', 'Subtype').asName()).toBe('Watermark')
    doc.setLayerVisible(0, false)
    expect(countInRect(renderRgb(mupdf, doc.loadPage(0)), [0, 0, 612, 792], reddish).hits).toBe(0)
    doc.setLayerVisible(0, true)
    // Not something Edit Content offers to move.
    expect(listContentObjects(doc, 0)).toEqual([])
    saveForInterop('m8-watermark.pdf', doc.saveToBuffer('garbage,compress').asUint8Array().slice())
  })

  it('PaperTidy watermarks are removable: the pages come back pixel-identical, even after their streams were merged', () => {
    const doc = open('rotatedCropped')
    const before = Array.from({ length: doc.countPages() }, (_, p) => renderRgb(mupdf, doc.loadPage(p)))
    addWatermark(doc, draft({ behind: false }), undefined, undefined)
    addWatermark(
      doc,
      draft({
        replace: false,
        anchor: 'top-left',
        rotation: 0,
        content: {
          kind: 'text',
          text: 'COPY',
          font: { kind: 'bundled', id: 'noto-sans-bold' },
          size: 24,
          color: [0.9, 0, 0]
        }
      }),
      NOTO_BOLD,
      undefined
    )
    expect(same(renderRgb(mupdf, doc.loadPage(1)), before[1] as ReturnType<typeof renderRgb>)).toBe(false)
    // Another program merges page 1's streams into one.
    const merged = readPageContent(doc, 1)
    doc.findPage(1).put('Contents', doc.addStream(merged.bytes, {}))
    expect(removeDecorations(doc, 'Watermark')).toBe(doc.countPages())
    for (let p = 0; p < doc.countPages(); p++)
      expect(
        same(renderRgb(mupdf, doc.loadPage(p)), before[p] as ReturnType<typeof renderRgb>),
        `page ${p}`
      ).toBe(true)
    expect(doc.getTrailer().get('Root', 'OCProperties').isNull()).toBe(true)
  })

  it('behind the content or over it; replace takes out the earlier one; a page range is kept', () => {
    // The big red picture of content-edit.pdf is at page-space 72..192 × 132..192.
    const red = (r: number, g: number, b: number): boolean => r > 180 && g < 80 && b < 80
    const blue: WatermarkSpec['content'] = {
      kind: 'text',
      text: 'X',
      font: { kind: 'standard', name: 'Helvetica-Bold' },
      size: 200,
      color: [0, 0, 1]
    }
    const spec = draft({
      content: blue,
      opacity: 1,
      rotation: 0,
      anchor: 'top-left',
      offset: [40, 80],
      pages: [0]
    })
    const under = open('contentEdit')
    addWatermark(under, spec, undefined, undefined)
    expect(countInRect(renderRgb(mupdf, under.loadPage(0)), [80, 140, 185, 185], red).hits).toBe(105 * 45)
    const over = open('contentEdit')
    addWatermark(over, { ...spec, behind: false }, undefined, undefined)
    expect(countInRect(renderRgb(mupdf, over.loadPage(0)), [80, 140, 185, 185], red).hits).toBeLessThan(
      105 * 45
    )
    // Only page 0.
    expect(readPageContent(over, 2).ops.some((o) => o.op === 'BDC')).toBe(false)
    // Replace: the second one alone stays.
    addWatermark(over, { ...spec, behind: true, content: { ...blue, text: 'Y' } }, undefined, undefined)
    const names = new Set<string>()
    for (const op of readPageContent(over, 0).ops)
      if (op.op === 'Do') names.add((op.operands[0] as { name: string }).name)
    expect([...names].filter((n) => n.startsWith('PaperTidyD'))).toHaveLength(1)
  })

  it('a picture watermark scales with each page, on rotated pages too', () => {
    const doc = open('rotatedCropped')
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 40, 20], false)
    const px = pm.getPixels()
    for (let i = 0; i < 800; i++) px.set([230, 20, 20], i * 3)
    const image = pm.asPNG().slice()
    addWatermark(
      doc,
      draft({ content: { kind: 'image', scale: 0.5 }, rotation: 0, opacity: 1, pages: [1, 2] }),
      undefined,
      image
    )
    for (const p of [1, 2]) {
      const page = doc.loadPage(p)
      const [, , w, h] = page.getBounds()
      // Half the page wide, 2:1, centred.
      const box = [w / 2 - w / 4 + 3, h / 2 - w / 8 + 3, w / 2 + w / 4 - 3, h / 2 + w / 8 - 3]
      const hits = countInRect(renderRgb(mupdf, page), box, reddish).hits
      const area = ((box[2] ?? 0) - (box[0] ?? 0)) * ((box[3] ?? 0) - (box[1] ?? 0))
      // Covered, give or take a row of pixels at the edges.
      expect(hits / area, `page ${p}`).toBeGreaterThan(0.98)
    }
    expect(readPageContent(doc, 0).ops.some((o) => o.op === 'BDC')).toBe(false)
  })
})
