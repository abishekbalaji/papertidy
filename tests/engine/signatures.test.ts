import { beforeAll, describe, expect, it } from 'vitest'
import type { AnnotInfo, EditCommand, EngineResult } from '../../src/shared/engine-types'
import type { SignaturePayload } from '../../src/shared/signing/signatures'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { countSignatures, flattenAnnotations } from '../../src/engine/annotations/flatten'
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

/** A wide, short signature: a zigzag 200 × 50 pt, blue. */
const zigzag: SignaturePayload = {
  type: 'strokes',
  width: 200,
  height: 50,
  strokes: [
    [
      [5, 45],
      [50, 5],
      [100, 45],
      [150, 5],
      [195, 45]
    ]
  ],
  color: [0, 0, 0.8],
  lineWidth: 4
}

const blue = (r: number, g: number, b: number): boolean => b > 150 && r < 100 && g < 100
const green = (r: number, g: number, b: number): boolean => g > 120 && r < 80 && b < 80

const sign = (
  page: number,
  payload: SignaturePayload,
  center: [number, number],
  width: number,
  rotation = 0
): EditCommand => ({
  kind: 'addSignature',
  page,
  signature: 'signature',
  payload,
  center,
  width,
  rotation,
  author: 'Me'
})

/** The bounding box of the pixels matching `pred` on a page render at 1×. */
function inkBox(
  img: ReturnType<typeof renderRgb>,
  pred: (r: number, g: number, b: number) => boolean
): number[] {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * img.n
      if (pred(img.px[i] ?? 0, img.px[i + 1] ?? 0, img.px[i + 2] ?? 0)) {
        x0 = Math.min(x0, x)
        y0 = Math.min(y0, y)
        x1 = Math.max(x1, x)
        y1 = Math.max(y1, y)
      }
    }
  return [x0, y0, x1, y1]
}

function saved(e: Engine): Uint8Array {
  return expectOk(e.save('d', 'full')).bytes
}

describe('signatures on the page (M7)', () => {
  it('places a drawn signature where asked, at the asked width; it is a stamp PaperTidy can move, resize and turn but not restyle', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const [id] = expectOk(e.apply('d', sign(0, zigzag, [300, 500], 150))).created ?? []
    const a = expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id) as AnnotInfo
    expect(a).toMatchObject({ type: 'Stamp', signature: { kind: 'signature', rotation: 0 }, editable: false })
    expect(a.movable && a.resizable && a.deletable).toBe(true)
    // 150 wide, 37.5 high, centred on (300, 500).
    expect(a.rect.map((v) => Math.round(v * 10) / 10)).toEqual([225, 481.3, 375, 518.8])
    const img = renderRgb(mupdf, new mupdf.PDFDocument(saved(e)).loadPage(0))
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = inkBox(img, blue)
    expect(x0).toBeGreaterThanOrEqual(224)
    expect(x1).toBeLessThanOrEqual(376)
    expect(x1 - x0).toBeGreaterThan(130)
    expect(y1 - y0).toBeLessThan(40)
    expect(
      e.apply('d', { kind: 'setAnnotationProps', page: 0, ids: [id ?? 0], props: { color: [1, 0, 0] } })
    ).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED' }
    })
    expectOk(
      e.apply('d', { kind: 'setAnnotationProps', page: 0, ids: [id ?? 0], props: { author: 'Someone' } })
    )
  })

  it('a picture keeps its transparency: the page shows through around the ink', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    // 80 × 40 px: green bars at the sides, transparent in the middle.
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 80, 40], true)
    const px = pm.getPixels()
    for (let i = 0; i < 80 * 40; i++)
      px.set(i % 80 < 20 || i % 80 >= 60 ? [0, 170, 0, 255] : [0, 0, 0, 0], i * 4)
    const png = pm.asPNG().slice()
    expectOk(e.apply('d', sign(0, { type: 'image', width: 80, height: 40, png }, [200, 400], 160)))
    const img = renderRgb(mupdf, new mupdf.PDFDocument(saved(e)).loadPage(0))
    expect(countInRect(img, [122, 362, 158, 438], green).hits).toBeGreaterThan(2000)
    expect(countInRect(img, [170, 365, 230, 435], green).hits).toBe(0)
  })

  it('turns about its centre, keeping its size; undo turns it back', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const [id = 0] = expectOk(e.apply('d', sign(0, zigzag, [300, 400], 200))).created ?? []
    expectOk(e.apply('d', { kind: 'rotateSignature', page: 0, id, rotation: 90 }))
    const a = expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id)
    expect(a?.signature?.rotation).toBe(90)
    // 200 × 50 turned: 50 × 200 about (300, 400).
    expect(a?.rect.map((v) => Math.round(v))).toEqual([275, 300, 325, 500])
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = inkBox(
      renderRgb(mupdf, new mupdf.PDFDocument(saved(e)).loadPage(0)),
      blue
    )
    expect(y1 - y0).toBeGreaterThan(170)
    expect(x1 - x0).toBeLessThan(55)
    // 30°: a box between the two.
    expectOk(e.apply('d', { kind: 'rotateSignature', page: 0, id, rotation: 30 }))
    const b = expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id)
    const w = (b?.rect[2] ?? 0) - (b?.rect[0] ?? 0)
    expect(w).toBeCloseTo(200 * Math.cos(Math.PI / 6) + 50 * Math.sin(Math.PI / 6), 0)
    expect(expectOk(e.undo('d')).state.undoLabel).toBe('Rotate Signature')
    expect(expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id)?.signature?.rotation).toBe(90)
  })

  it('comes out upright on pages with /Rotate 90, 180 and 270', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('rotatedCropped').bytes()))
    for (const page of [1, 2, 3]) expectOk(e.apply('d', sign(page, zigzag, [200, 200], 200)))
    const doc = new mupdf.PDFDocument(saved(e))
    for (const page of [1, 2, 3]) {
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = inkBox(renderRgb(mupdf, doc.loadPage(page)), blue)
      // Wide and short on screen, around (200, 200), whatever the page's rotation.
      expect(x1 - x0, `page ${page}`).toBeGreaterThan(180)
      expect(y1 - y0, `page ${page}`).toBeLessThan(60)
      expect(Math.abs((x0 + x1) / 2 - 200), `page ${page}`).toBeLessThan(4)
      expect(Math.abs((y0 + y1) / 2 - 200), `page ${page}`).toBeLessThan(4)
    }
    // Box 100..300 × 175..225. The zigzag starts at its bottom-left: on screen the left end is low.
    for (const page of [1, 2, 3]) {
      const img = renderRgb(mupdf, doc.loadPage(page))
      expect(countInRect(img, [100, 212, 112, 226], blue).hits, `page ${page}`).toBeGreaterThan(0)
      expect(countInRect(img, [100, 175, 112, 190], blue).hits, `page ${page}`).toBe(0)
    }
  })

  it('move, resize and a full save keep the appearance exactly', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const [id = 0] = expectOk(e.apply('d', sign(0, zigzag, [300, 400], 200, 15))).created ?? []
    const ap = (bytes: Uint8Array): string =>
      new mupdf.PDFDocument(bytes)
        .loadPage(0)
        .getAnnotations()
        .find((a) => a.getObject().asIndirect() === id)
        ?.getObject()
        .get('AP', 'N')
        .readStream()
        .asString() ?? ''
    const before = ap(saved(e))
    expect(before).toContain(' l S')
    expectOk(e.apply('d', { kind: 'moveAnnotations', page: 0, ids: [id], dx: 40, dy: -30 }))
    const r = expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id)?.rect ?? [0, 0, 0, 0]
    expectOk(
      e.apply('d', {
        kind: 'resizeAnnotation',
        page: 0,
        id,
        rect: [r[0], r[1], r[0] + (r[2] - r[0]) * 1.5, r[1] + (r[3] - r[1]) * 1.5]
      })
    )
    const bytes = saved(e)
    expect(ap(bytes)).toBe(before)
    saveForInterop('m7-signature-engine.pdf', bytes)
  })

  it('refuses bad payloads from the renderer', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const bad = { ...zigzag, strokes: [] } as SignaturePayload
    expect(e.apply('d', sign(0, bad, [100, 100], 100)).ok).toBe(false)
    expect(e.apply('d', sign(0, zigzag, [100, 100], 0)).ok).toBe(false)
    expect(e.apply('d', sign(9, zigzag, [100, 100], 100))).toMatchObject({
      ok: false,
      error: { code: 'NO_SUCH_PAGE' }
    })
  })
})

describe('flattening signatures (M7)', () => {
  it('only signatures become page content; other annotations stay live; the count is right', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('annotated').bytes()))
    const others = expectOk(e.pageAnnotations('d', 0)).map((a) => a.type)
    expectOk(e.apply('d', sign(0, zigzag, [300, 650], 200)))
    expectOk(e.apply('d', sign(0, zigzag, [300, 300], 200)))
    expect(expectOk(e.signatureCount('d'))).toBe(2)
    const doc = new mupdf.PDFDocument(saved(e))
    expect(countSignatures(doc)).toBe(2)
    expect(flattenAnnotations(doc, { signatures: true })).toBe(2)
    expect(countSignatures(doc)).toBe(0)
    const flat = new mupdf.PDFDocument(doc.saveToBuffer('garbage=1,compress').asUint8Array().slice())
    expect(
      flat
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getType())
    ).toEqual(others)
    // The ink is in the page content now: it renders without annotations.
    const img = renderRgb(mupdf, flat.loadPage(0), { annots: false })
    expect(countInRect(img, [200, 275, 400, 325], blue).hits).toBeGreaterThan(300)
  })
})
