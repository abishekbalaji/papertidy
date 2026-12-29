import { beforeAll, describe, expect, it } from 'vitest'
import type { AnnotSpec, EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { countInRect, renderRgb } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

/** A blank Letter page. */
function blank(e: Engine): void {
  const doc = new mupdf.PDFDocument()
  doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, doc.newDictionary(), ''))
  expectOk(e.open('d', doc.saveToBuffer('').asUint8Array().slice()))
}

const typewriter = (x: number, y: number, contents: string, size = 12): AnnotSpec => ({
  type: 'FreeText',
  author: 'Me',
  color: [0, 0, 0],
  opacity: 1,
  rect: [x, y, x + 10, y + 10],
  contents,
  font: 'Helv',
  size,
  background: [],
  borderWidth: 0,
  intent: 'FreeTextTypeWriter'
})

const dark = (r: number, g: number, b: number): boolean => r < 128 && g < 128 && b < 128

describe('Fill & Sign tools (M7)', () => {
  it('typewriter text fits its box to the text and keeps its top-left; the intent is saved', () => {
    const e = new Engine(mupdf)
    blank(e)
    const [id] =
      expectOk(
        e.apply('d', {
          kind: 'addAnnotations',
          items: [{ page: 0, spec: typewriter(100, 200, 'Grace Hopper') }]
        })
      ).created ?? []
    const a = expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id)
    expect(a).toMatchObject({ type: 'FreeText', intent: 'FreeTextTypeWriter', borderWidth: 0, color: [] })
    const [x0, y0, x1, y1] = a?.rect ?? [0, 0, 0, 0]
    expect([x0, y0]).toEqual([100, 200])
    // Helvetica "Grace Hopper" at 12 pt is about 70 pt wide; one line is 1.2 × 12 high (plus slack).
    expect(x1 - x0).toBeGreaterThan(65)
    expect(x1 - x0).toBeLessThan(80)
    expect(y1 - y0).toBeCloseTo(16.8, 1)
    // All the ink is inside the box (nothing clipped, nothing wrapped onto a second line).
    const saved = expectOk(e.save('d', 'full')).bytes
    const doc = new mupdf.PDFDocument(saved)
    const img = renderRgb(mupdf, doc.loadPage(0))
    const inside = countInRect(img, [x0, y0, x1, y1], dark).hits
    const all = countInRect(img, [0, 0, 612, 792], dark).hits
    expect(inside).toBeGreaterThan(50)
    expect(inside).toBe(all)
    expect(doc.loadPage(0).getAnnotations()[0]?.getObject().get('IT').toString()).toBe('/FreeTextTypeWriter')
  })

  it('editing the text and changing its size refit the box; plain free text keeps its box', () => {
    const e = new Engine(mupdf)
    blank(e)
    const plain: AnnotSpec = {
      type: 'FreeText',
      author: 'Me',
      color: [0, 0, 0],
      opacity: 1,
      rect: [100, 400, 300, 450],
      contents: 'Box',
      font: 'Helv',
      size: 12,
      background: [],
      borderWidth: 0
    }
    const created =
      expectOk(
        e.apply('d', {
          kind: 'addAnnotations',
          items: [
            { page: 0, spec: typewriter(100, 200, 'Hi') },
            { page: 0, spec: plain }
          ]
        })
      ).created ?? []
    const [tw, ft] = created
    if (tw === undefined || ft === undefined) throw new Error('not created')
    const rectOf = (id: number): readonly number[] =>
      expectOk(e.pageAnnotations('d', 0)).find((x) => x.id === id)?.rect ?? []
    const small = rectOf(tw)
    expectOk(
      e.apply('d', {
        kind: 'setAnnotationContents',
        page: 0,
        id: tw,
        contents: 'A much longer line\nand a second'
      })
    )
    const longer = rectOf(tw)
    expect((longer[2] ?? 0) - (longer[0] ?? 0)).toBeGreaterThan(((small[2] ?? 0) - (small[0] ?? 0)) * 3)
    expect((longer[3] ?? 0) - (longer[1] ?? 0)).toBeCloseTo(2 * 14.4 + 2.4, 1)
    expect(longer.slice(0, 2)).toEqual(small.slice(0, 2))
    expectOk(e.apply('d', { kind: 'setAnnotationProps', page: 0, ids: [tw], props: { font: { size: 24 } } }))
    const bigger = rectOf(tw)
    expect((bigger[3] ?? 0) - (bigger[1] ?? 0)).toBeCloseTo(2 * 28.8 + 4.8, 1)
    expectOk(
      e.apply('d', { kind: 'setAnnotationContents', page: 0, id: ft, contents: 'Much longer text than fits' })
    )
    expect(rectOf(ft)).toEqual([100, 400, 300, 450])
    // One undo step each.
    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(rectOf(tw)).toEqual(longer)
  })

  it('check, cross and dot render in their box', () => {
    const e = new Engine(mupdf)
    blank(e)
    const base = { author: 'Me', color: [0, 0, 0], opacity: 1 } as const
    const items: { page: number; spec: AnnotSpec }[] = [
      {
        page: 0,
        spec: {
          ...base,
          type: 'Ink',
          borderWidth: 1.5,
          ink: [
            [
              [100, 106.6],
              [104.6, 110.8],
              [112, 101.2]
            ]
          ]
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'Ink',
          borderWidth: 1.5,
          ink: [
            [
              [200, 100],
              [212, 112]
            ],
            [
              [212, 100],
              [200, 112]
            ]
          ]
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'Circle',
          rect: [300, 103, 306, 109],
          borderWidth: 0,
          interiorColor: [0, 0, 0]
        }
      }
    ]
    expectOk(e.apply('d', { kind: 'addAnnotations', items }))
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const img = renderRgb(mupdf, doc.loadPage(0), { scale: 4 })
    const at = (r: [number, number, number, number]): number =>
      countInRect(
        img,
        r.map((v) => v * 4),
        dark
      ).hits
    expect(at([99, 100, 113, 112])).toBeGreaterThan(100)
    expect(at([199, 99, 213, 113])).toBeGreaterThan(200)
    // A filled dot: its middle is dark.
    expect(at([302, 105, 304, 107])).toBeGreaterThan(50)
  })
})
