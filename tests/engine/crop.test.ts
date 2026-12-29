import { beforeAll, describe, expect, it } from 'vitest'
import { DocBuilder } from '../../scripts/fixtures/builders'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { contentBounds, padded } from '../../src/engine/pages/crop'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

function opened(name: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

const size = (e: Engine, page: number) => {
  const s = expectOk(e.pageSize('d', page))
  return [Math.round(s.width), Math.round(s.height)]
}

describe('crop (M5)', () => {
  it('crops by a box in page space, on any rotation; one undo step', () => {
    const e = opened('rotatedCropped')
    const n = expectOk(e.pageSizes('d')).length
    const before = Array.from({ length: n }, (_, i) => size(e, i))
    // 40 pt off the left and top, 20 off the right and bottom, as the page is shown.
    const boxes = before.map(([w = 0, h = 0], page) => ({
      page,
      rect: [40, 40, w - 20, h - 20] as const
    }))
    const r = expectOk(e.apply('d', { kind: 'cropPages', boxes }))
    expect(r.state.undoLabel).toBe('Crop Pages')
    expect(r.change).toEqual({ pages: boxes.map((b) => b.page), text: true })
    for (let i = 0; i < n; i++)
      expect(size(e, i)).toEqual([(before[i]?.[0] ?? 0) - 60, (before[i]?.[1] ?? 0) - 60])
    // The crop survives saving.
    const saved = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const b = saved.loadPage(1).getBounds()
    expect([Math.round(b[2] - b[0]), Math.round(b[3] - b[1])]).toEqual([
      (before[1]?.[0] ?? 0) - 60,
      (before[1]?.[1] ?? 0) - 60
    ])
    expectOk(e.undo('d'))
    for (let i = 0; i < n; i++) expect(size(e, i)).toEqual(before[i])
  })

  it('annotations stay on their content', () => {
    const e = opened('annotated')
    const [a] = expectOk(e.pageAnnotations('d', 0))
    const [w = 0, h = 0] = size(e, 0)
    expectOk(e.apply('d', { kind: 'cropPages', boxes: [{ page: 0, rect: [50, 60, w, h] }] }))
    const [b] = expectOk(e.pageAnnotations('d', 0))
    expect(Math.round((b?.rect[0] ?? 0) - (a?.rect[0] ?? 0))).toBe(-50)
    expect(Math.round((b?.rect[1] ?? 0) - (a?.rect[1] ?? 0))).toBe(-60)
  })

  it('removing a crop shows the whole page again', () => {
    const e = opened('rotatedCropped')
    // Page 5 of the fixture has a CropBox inset from a Letter MediaBox.
    expect(size(e, 4)).toEqual([512, 712])
    const r = expectOk(e.apply('d', { kind: 'cropPages', boxes: [{ page: 4, rect: null }] }))
    expect(r.state.undoLabel).toBe('Remove Crop')
    expect(size(e, 4)).toEqual([612, 792])
  })

  it('refuses crops outside the page or too small, and changes nothing', () => {
    const e = opened('simple')
    for (const rect of [
      [-10, 0, 100, 100],
      [0, 0, 700, 100],
      [10, 10, 12, 500]
    ] as const) {
      expect(e.apply('d', { kind: 'cropPages', boxes: [{ page: 0, rect }] })).toMatchObject({
        ok: false,
        error: { code: 'BAD_CROP' }
      })
    }
    expect(e.apply('d', { kind: 'cropPages', boxes: [{ page: 5, rect: null }] })).toMatchObject({ ok: false })
    expect(e.editState('d')).toMatchObject({ ok: true, value: { canUndo: false } })
  })

  it('content bounds: visible ink only, null for a blank page', () => {
    const b = new DocBuilder(mupdf)
    b.addRawPage([0, 0, 612, 792], '0 0 0 rg 100 200 50 40 re f')
    // Same box on a white full-page background.
    b.addRawPage([0, 0, 612, 792], '1 1 1 rg 0 0 612 792 re f 0 0 0 rg 100 200 50 40 re f')
    b.addRawPage([0, 0, 612, 792], '')
    const doc = new mupdf.PDFDocument(b.save(''))
    b.destroy()
    provideMupdf(mupdf)
    // User space y 200..240 → page space y 552..592.
    for (const p of [0, 1]) {
      const r = contentBounds(doc.loadPage(p))
      expect(r?.map((v) => Math.round(v))).toEqual([100, 552, 150, 592])
    }
    expect(contentBounds(doc.loadPage(2))).toBeNull()
    expect(padded([0, 0, 612, 792], [100, 552, 150, 592], 6)).toEqual([94, 546, 156, 598])
    expect(padded([0, 0, 612, 792], [2, 3, 610, 790], 6)).toEqual([0, 0, 612, 792])
  })
})
