import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { flattenAnnotations } from '../../src/engine/annotations/flatten'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { AnnotSpec, EditCommand, EngineResult } from '../../src/shared/engine-types'
import { fillMarkSpec } from '../../src/shared/annotations/fill-marks'
import type { SignaturePayload } from '../../src/shared/signing/signatures'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

const blue = (r: number, g: number, b: number): boolean => b > 120 && r < 90 && g < 110
const dark = (r: number, g: number, b: number): boolean => r < 90 && g < 90 && b < 90

/** A drawn signature: a looped scrawl with an underline, blue. */
const drawn: SignaturePayload = {
  type: 'strokes',
  width: 220,
  height: 60,
  strokes: [
    [
      [8, 40],
      [30, 10],
      [45, 45],
      [70, 15],
      [90, 42],
      [120, 12],
      [140, 40],
      [175, 20],
      [212, 30]
    ],
    [
      [20, 52],
      [200, 52]
    ]
  ],
  color: [0.1, 0.2, 0.6],
  lineWidth: 2.5
}

/** A picture signature (as typed or imported ones are): dark ink bars on transparency. */
function picture(): SignaturePayload {
  const w = 240
  const h = 60
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], true)
  const px = pm.getPixels()
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ink = Math.abs(y - 30 - 18 * Math.sin(x / 18)) < 4
      px.set(ink ? [20, 20, 20, 255] : [0, 0, 0, 0], (y * w + x) * 4)
    }
  return { type: 'image', width: w, height: h, png: pm.asPNG().slice() }
}

const style = { author: 'Grace Hopper', color: [0, 0, 0], size: 12 }
const page = { width: 612, height: 792 }

/**
 * The files for the owner's interop check (Acrobat, Preview, Chrome):
 * m7-signed.pdf (Fill & Sign text, date, marks, a drawn signature, a picture
 * signature and turned initials, all as annotations) and m7-signed-flat.pdf
 * (the same with the signatures flattened, as Save does by default).
 */
describe('M7 interop: a signed page', () => {
  it('saves a page signed every way; reopened, everything is there and draws; flattened, the signatures are page content', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const marks: AnnotSpec[] = [
      fillMarkSpec('text', [72, 300], page, style, 'Grace Hopper'),
      fillMarkSpec('date', [72, 330], page, style, '10/22/2026'),
      fillMarkSpec('check', [80, 370], page, style),
      fillMarkSpec('cross', [110, 370], page, style),
      fillMarkSpec('dot', [140, 370], page, style)
    ]
    expectOk(e.apply('d', { kind: 'addAnnotations', items: marks.map((spec) => ({ page: 0, spec })) }))
    const sign = (
      signature: 'signature' | 'initials',
      payload: SignaturePayload,
      center: [number, number],
      width: number,
      rotation = 0
    ): EditCommand => ({
      kind: 'addSignature',
      page: 0,
      signature,
      payload,
      center,
      width,
      rotation,
      author: 'Grace Hopper'
    })
    expectOk(e.apply('d', sign('signature', drawn, [200, 480], 165)))
    expectOk(e.apply('d', sign('signature', picture(), [420, 480], 165)))
    expectOk(e.apply('d', sign('initials', drawn, [300, 600], 60, 345)))
    const saved = expectOk(e.save('d', 'incremental'))
    saveForInterop('m7-signed.pdf', saved.bytes)

    const doc = new mupdf.PDFDocument(saved.bytes)
    const annots = doc.loadPage(0).getAnnotations()
    expect(annots.map((a) => a.getType())).toEqual([
      'FreeText',
      'FreeText',
      'Ink',
      'Ink',
      'Circle',
      'Stamp',
      'Stamp',
      'Stamp'
    ])
    // Rule 2: every annotation carries its own appearance; nothing needs rebuilding.
    for (const a of annots) expect(a.getObject().get('AP', 'N').isStream(), a.getType()).toBe(true)
    expect(annots[0]?.getObject().get('IT').toString()).toBe('/FreeTextTypeWriter')
    const img = renderRgb(mupdf, doc.loadPage(0))
    expect(countInRect(img, [117, 460, 283, 500], blue).hits).toBeGreaterThan(300)
    expect(countInRect(img, [337, 460, 503, 500], dark).hits).toBeGreaterThan(300)
    expect(countInRect(img, [265, 580, 335, 620], blue).hits).toBeGreaterThan(5)

    // Flattened (Save's default): the three signatures move into the page content.
    expect(flattenAnnotations(doc, { signatures: true })).toBe(3)
    const flatBytes = doc.saveToBuffer('garbage=1,compress').asUint8Array().slice()
    saveForInterop('m7-signed-flat.pdf', flatBytes)
    const flat = new mupdf.PDFDocument(flatBytes)
    expect(
      flat
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getType())
    ).toEqual(['FreeText', 'FreeText', 'Ink', 'Ink', 'Circle'])
    const content = renderRgb(mupdf, flat.loadPage(0), { annots: false })
    expect(countInRect(content, [117, 460, 283, 500], blue).hits).toBeGreaterThan(300)
    expect(countInRect(content, [337, 460, 503, 500], dark).hits).toBeGreaterThan(300)
    // And the page looks the same as before flattening.
    const before = renderRgb(mupdf, new mupdf.PDFDocument(saved.bytes).loadPage(0))
    const after = renderRgb(mupdf, flat.loadPage(0))
    let differ = 0
    for (let i = 0; i < before.px.length; i++)
      if (Math.abs((before.px[i] ?? 0) - (after.px[i] ?? 0)) > 40) differ++
    expect(differ / before.px.length).toBeLessThan(0.001)
  })
})
