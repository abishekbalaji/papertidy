import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { OUTPUT_OPTIONS, nUpDocument } from '../../src/engine/pages/assemble'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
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

const A4 = { width: 595.28, height: 841.89 }
const round = (r: readonly number[]): number[] => r.map((v) => Math.round(v))

/** Bounding box of the first hit for `needle` (page space). */
function textBox(page: Mupdf.Page, needle: string): number[] {
  const q = page.search(needle, '')[0]?.[0]
  if (!q) return []
  const xs = [q[0], q[2], q[4], q[6]]
  const ys = [q[1], q[3], q[5], q[7]]
  return round([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
}

describe('resize pages (M5)', () => {
  it('scales the content to fit and centres it; undo puts it back', () => {
    const e = opened('simple')
    const before = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const t0 = textBox(before.loadPage(0), 'Hello Folio')
    const r = expectOk(e.apply('d', { kind: 'resizePages', items: [{ page: 0, ...A4 }] }))
    expect(r.state.undoLabel).toBe('Resize Page')
    expect(round(Object.values(expectOk(e.pageSize('d', 0))))).toEqual([595, 842])
    const after = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    // Letter into A4: scale 595.28/612 (width-bound), centred vertically.
    const s = A4.width / 612
    const ty = (A4.height - 792 * s) / 2
    const expected = [t0[0] ?? 0, t0[1] ?? 0, t0[2] ?? 0, t0[3] ?? 0].map((v, i) =>
      i % 2 === 0 ? v * s : A4.height - (s * (792 - v) + ty)
    )
    textBox(after.loadPage(0), 'Hello Folio').forEach((v, i) => {
      expect(Math.abs(v - (expected[i] ?? 0))).toBeLessThanOrEqual(1)
    })
    saveForInterop('m5-resized.pdf', expectOk(e.save('d', 'full')).bytes)
    expectOk(e.undo('d'))
    expect(round(Object.values(expectOk(e.pageSize('d', 0))))).toEqual([612, 792])
  })

  it('annotations move and scale with the content', () => {
    const e = opened('annotated')
    const before = expectOk(e.pageAnnotations('d', 0))
    expectOk(e.apply('d', { kind: 'resizePages', items: [{ page: 0, width: 306, height: 396 }] }))
    const after = expectOk(e.pageAnnotations('d', 0))
    expect(after.map((a) => a.type)).toEqual(before.map((a) => a.type))
    // Half size: every annotation's box is half as big and half as far from the corner.
    for (const [i, a] of after.entries()) {
      const b = before[i]
      // Notes keep their 16 pt icon (MuPDF reports them at that size, D-003).
      if (!b || a.type === 'Text') continue
      expect(Math.abs(a.rect[0] - b.rect[0] / 2)).toBeLessThan(1.5)
      expect(Math.abs(a.rect[2] - a.rect[0] - (b.rect[2] - b.rect[0]) / 2)).toBeLessThan(1.5)
    }
  })

  it('a rotated page gets the size as it is shown', () => {
    const e = opened('rotatedCropped')
    // Page 2 has /Rotate 90.
    expectOk(e.apply('d', { kind: 'resizePages', items: [{ page: 1, ...A4 }] }))
    expect(round(Object.values(expectOk(e.pageSize('d', 1))))).toEqual([595, 842])
  })

  it('refuses sizes outside PDF’s limits', () => {
    const e = opened('simple')
    expect(e.apply('d', { kind: 'resizePages', items: [{ page: 0, width: 1, height: 100 }] })).toMatchObject({
      ok: false
    })
  })
})

describe('N-up (M5)', () => {
  const open = (name: string): Mupdf.PDFDocument => new mupdf.PDFDocument(fixture(name).bytes())
  const saved = (doc: Mupdf.PDFDocument): Mupdf.PDFDocument =>
    new mupdf.PDFDocument(doc.saveToBuffer(OUTPUT_OPTIONS).asUint8Array().slice())

  it('2-up: two pages side by side on a landscape sheet, in order', () => {
    const out = saved(
      nUpDocument(open('organizer'), { perSheet: 2, sheet: null, order: 'across', margin: 18, borders: true })
    )
    expect(out.countPages()).toBe(3)
    const sheet = out.loadPage(0)
    expect(round(sheet.getBounds())).toEqual([0, 0, 792, 612])
    const left = textBox(sheet, 'Organizer page 1')
    const right = textBox(sheet, 'Organizer page 2')
    expect((left[0] ?? 0) < 396 && (right[0] ?? 0) > 396).toBe(true)
    expect(textBox(out.loadPage(2), 'Organizer page 6').length).toBe(4)
    // Bookmarks point at the sheets.
    expect((out.loadOutline() ?? []).map((i) => i.page)).toEqual([0, 1])
    saveForInterop('m5-nup.pdf', out.saveToBuffer(OUTPUT_OPTIONS).asUint8Array().slice())
  })

  it('4-up, down first: page 2 is under page 1', () => {
    const out = saved(
      nUpDocument(open('organizer'), { perSheet: 4, sheet: null, order: 'down', margin: 12, borders: false })
    )
    expect(out.countPages()).toBe(2)
    const sheet = out.loadPage(0)
    const p1 = textBox(sheet, 'Organizer page 1')
    const p2 = textBox(sheet, 'Organizer page 2')
    const p3 = textBox(sheet, 'Organizer page 3')
    expect(Math.abs((p1[0] ?? 0) - (p2[0] ?? 0))).toBeLessThan(2)
    expect((p2[1] ?? 0) > (p1[1] ?? 0)).toBe(true)
    expect((p3[0] ?? 0) > (p1[0] ?? 0) + 100).toBe(true)
  })

  it('pages are placed as they are shown, and annotations are on the sheet', () => {
    // rotatedCropped page 2 has /Rotate 90: its text runs top to bottom on the sheet.
    const rot = saved(
      nUpDocument(open('rotatedCropped'), {
        perSheet: 4,
        sheet: null,
        order: 'across',
        margin: 12,
        borders: false
      })
    )
    // The word "Rotate" on each of the four pages (0, 90, 180, 270) runs the way it does on the
    // page as shown: the sheet has all four directions.
    const source = open('rotatedCropped')
    const dir = (q: readonly number[]): string => {
      // Quad points: upper-left, upper-right, lower-left, lower-right.
      const [ulx = 0, uly = 0, urx = 0, ury = 0] = q
      const dx = urx - ulx
      const dy = ury - uly
      return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
    }
    const shown = [0, 1, 2, 3].map((p) => dir(source.loadPage(p).search('Rotate', '')[0]?.[0] ?? []))
    expect(new Set(shown).size).toBe(4)
    const onSheet = rot
      .loadPage(0)
      .search('Rotate', '')
      .map((hit) => dir(hit[0] ?? []))
    expect(onSheet.sort()).toEqual([...shown].sort())

    const ann = saved(
      nUpDocument(open('annotated'), {
        perSheet: 2,
        sheet: { width: 792, height: 612 },
        order: 'across',
        margin: 18,
        borders: false
      })
    )
    expect(ann.loadPage(0).getAnnotations()).toHaveLength(0)
    const img = renderRgb(mupdf, ann.loadPage(0))
    const yellow = countInRect(img, [0, 0, 792, 612], (r, g, b) => r > 220 && g > 200 && b < 120)
    expect(yellow.hits).toBeGreaterThan(50)
  })
})
