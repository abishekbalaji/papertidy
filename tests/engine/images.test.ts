import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { ContentObjectInfo, EngineResult } from '../../src/shared/engine-types'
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

const red = (r: number, g: number, b: number): boolean => r > 180 && g < 80 && b < 80
const blue = (r: number, g: number, b: number): boolean => b > 180 && r < 80 && g < 80
const green = (r: number, g: number, b: number): boolean => g > 150 && r < 80 && b < 80

/** A PNG: green, with a transparent band down the middle when `hole`. */
function png(w: number, h: number, hole = false): Uint8Array {
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], true)
  const px = pm.getPixels()
  for (let i = 0; i < w * h; i++) {
    const x = i % w
    px.set(hole && x >= w / 3 && x < (2 * w) / 3 ? [0, 0, 0, 0] : [0, 180, 0, 255], i * 4)
  }
  return pm.asPNG().slice()
}

function opened(): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture('contentEdit').bytes()))
  return e
}

const list = (e: Engine, page = 0): ContentObjectInfo[] => expectOk(e.contentObjects('d', page))
const render = (e: Engine, page = 0): ReturnType<typeof renderRgb> =>
  renderRgb(mupdf, new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes).loadPage(page))
const near = (a: readonly number[], b: readonly number[], tol = 0.6): boolean =>
  a.every((v, i) => Math.abs(v - (b[i] ?? NaN)) <= tol)

describe('images (M8)', () => {
  it('lists the page’s images: its own ones editable, the one inside a form not', () => {
    const e = opened()
    const items = list(e)
    expect(items.map((i) => [i.source, i.editable, i.kind])).toEqual([
      ['page', true, 'image'],
      ['page', true, 'image'],
      ['page', true, 'image'],
      ['page', true, 'image'],
      ['page', false, 'image']
    ])
    // Page space (y down): the big red one is at user 72..192 × 600..660.
    expect(near(items[0]?.rect ?? [], [72, 132, 192, 192])).toBe(true)
    expect(items.every((i) => i.id < 0)).toBe(true)
    const locked = items[4]
    expect(e.apply('d', { kind: 'deleteContent', page: 0, ids: [locked?.id ?? 0] })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' }
    })
  })

  it('moves, resizes, deletes and replaces the page’s own images, one undo step each', () => {
    const e = opened()
    const before = render(e)
    const [bigA] = list(e)
    expectOk(e.apply('d', { kind: 'moveContent', page: 0, ids: [bigA?.id ?? 0], dx: 300, dy: -100 }))
    let img = render(e)
    expect(countInRect(img, [80, 140, 180, 185], red).hits).toBe(0)
    expect(countInRect(img, [380, 40, 480, 85], red).hits).toBeGreaterThan(4000)
    // Resize the nested blue one (user 300..400 × 600..650) to 200 × 100.
    const blueOne = list(e).find((i) => near(i.rect, [300, 142, 400, 192]))
    expect(blueOne).toBeDefined()
    expectOk(
      e.apply('d', { kind: 'resizeContent', page: 0, id: blueOne?.id ?? 0, rect: [300, 142, 500, 242] })
    )
    expect(list(e).some((i) => near(i.rect, [300, 142, 500, 242]))).toBe(true)
    img = render(e)
    expect(countInRect(img, [310, 150, 490, 235], blue).hits).toBeGreaterThan(14000)
    // Delete the inline image; replace the small red one with a square green picture (fitted, centred).
    const inline = list(e).find((i) => near(i.rect, [300, 252, 380, 292]))
    expectOk(e.apply('d', { kind: 'deleteContent', page: 0, ids: [inline?.id ?? 0] }))
    const small = list(e).find((i) => near(i.rect, [72, 262, 132, 292]))
    const [replaced = 0] =
      expectOk(e.apply('d', { kind: 'replaceImage', page: 0, id: small?.id ?? 0, image: png(10, 10) }))
        .created ?? []
    const now = list(e)
    const r = now.find((i) => i.id === replaced)
    expect(r).toMatchObject({ source: 'papertidy', kind: 'image', editable: true })
    expect(near(r?.rect ?? [], [87, 262, 117, 292])).toBe(true)
    img = render(e)
    expect(countInRect(img, [90, 265, 114, 289], green).hits).toBeGreaterThan(500)
    expect(countInRect(img, [72, 262, 86, 292], red).hits).toBe(0)
    expect(
      countInRect(img, [300, 252, 380, 292], (r1, g1, b1) => r1 < 120 && g1 < 120 && b1 < 120).hits
    ).toBe(0)
    saveForInterop('m8-images-edited.pdf', expectOk(e.save('d', 'full')).bytes)
    for (let k = 0; k < 4; k++) expectOk(e.undo('d'))
    const back = render(e)
    let differ = 0
    for (let i = 0; i < back.px.length; i++) if (back.px[i] !== before.px[i]) differ++
    expect(differ).toBe(0)
  })

  it('adds a picture (transparency kept), then moves, resizes, replaces and deletes it', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const [id = 0] =
      expectOk(
        e.apply('d', { kind: 'addImage', page: 0, rect: [100, 300, 250, 400], image: png(30, 20, true) })
      ).created ?? []
    expect(list(e)).toMatchObject([{ id, source: 'papertidy', kind: 'image', width: 150, height: 100 }])
    let img = render(e)
    expect(countInRect(img, [105, 305, 145, 395], green).hits).toBeGreaterThan(3000)
    expect(countInRect(img, [155, 305, 195, 395], green).hits).toBe(0)
    expectOk(e.apply('d', { kind: 'moveContent', page: 0, ids: [id], dx: 50, dy: 50 }))
    expectOk(e.apply('d', { kind: 'resizeContent', page: 0, id, rect: [150, 350, 450, 550] }))
    expect(near(list(e)[0]?.rect ?? [], [150, 350, 450, 550])).toBe(true)
    const [again = 0] =
      expectOk(e.apply('d', { kind: 'replaceImage', page: 0, id, image: png(10, 10) })).created ?? []
    expect(near(list(e)[0]?.rect ?? [], [200, 350, 400, 550])).toBe(true)
    img = render(e)
    expect(countInRect(img, [210, 360, 390, 540], green).hits).toBeGreaterThan(30000)
    expectOk(e.apply('d', { kind: 'deleteContent', page: 0, ids: [again] }))
    expect(list(e)).toEqual([])
  })

  it('moves an image on a rotated page in page space', () => {
    const e = opened()
    const [only] = list(e, 1)
    expect(only?.editable).toBe(true)
    expectOk(e.apply('d', { kind: 'moveContent', page: 1, ids: [only?.id ?? 0], dx: 40, dy: 30 }))
    const [moved] = list(e, 1)
    expect(
      near(
        moved?.rect ?? [],
        (only?.rect ?? []).map((v, i) => v + (i % 2 === 0 ? 40 : 30))
      )
    ).toBe(true)
  })

  it('refuses what isn’t a PNG or JPEG', () => {
    const e = opened()
    expect(
      e.apply('d', {
        kind: 'addImage',
        page: 0,
        rect: [0, 0, 10, 10],
        image: new TextEncoder().encode('GIF89a')
      })
    ).toMatchObject({
      ok: false,
      error: { code: 'BAD_IMAGE' }
    })
  })
})
