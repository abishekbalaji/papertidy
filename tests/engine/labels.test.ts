import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import type { LabelRange } from '../../src/shared/pages/page-labels'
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

/** Labels as MuPDF reads them from saved bytes (the reference). */
function mupdfLabels(e: Engine): string[] {
  const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
  return Array.from({ length: doc.countPages() }, (_, i) => doc.loadPage(i).getLabel())
}

describe('page labels (M5)', () => {
  it('reads the ranges and labels', () => {
    const e = opened('organizer')
    const r = expectOk(e.pageLabels('d'))
    expect(r.ranges).toEqual([
      { start: 0, style: 'r', prefix: '', first: 1 },
      { start: 2, style: 'D', prefix: '', first: 1 }
    ])
    expect(r.labels).toEqual(['i', 'ii', '1', '2', '3', '4'])
    expect(r.labels).toEqual(mupdfLabels(e))
  })

  it('writes new ranges as one undo step; MuPDF reads them the same way', () => {
    const e = opened('pages500')
    const ranges: LabelRange[] = [
      { start: 0, style: 'none', prefix: 'Cover', first: 1 },
      { start: 1, style: 'R', prefix: '', first: 1 },
      { start: 10, style: 'D', prefix: 'A-', first: 5 },
      { start: 100, style: 'a', prefix: '', first: 1 }
    ]
    const r = expectOk(e.apply('d', { kind: 'setPageLabels', ranges }))
    expect(r.state.undoLabel).toBe('Edit Page Labels')
    expect(r.change).toEqual({ pages: [], text: false, labels: true })
    const { labels } = expectOk(e.pageLabels('d'))
    expect(labels.slice(0, 3)).toEqual(['Cover', 'I', 'II'])
    expect(labels[10]).toBe('A-5')
    expect(labels[100 + 26]).toBe('aa')
    expect(labels).toEqual(mupdfLabels(e))
    expectOk(e.undo('d'))
    expect(expectOk(e.pageLabels('d')).labels[0]).toBe('1')
  })

  it('no ranges: plain numbers; bad ranges are refused', () => {
    const e = opened('organizer')
    expectOk(e.apply('d', { kind: 'setPageLabels', ranges: [] }))
    expect(expectOk(e.pageLabels('d')).labels).toEqual(['1', '2', '3', '4', '5', '6'])
    const bad = (ranges: LabelRange[]) => e.apply('d', { kind: 'setPageLabels', ranges })
    expect(bad([{ start: 9, style: 'D', prefix: '', first: 1 }])).toMatchObject({ ok: false })
    expect(
      bad([
        { start: 0, style: 'D', prefix: '', first: 1 },
        { start: 0, style: 'r', prefix: '', first: 1 }
      ])
    ).toMatchObject({ ok: false })
    expect(bad([{ start: 0, style: 'D', prefix: '', first: 0 }])).toMatchObject({ ok: false })
  })

  it('labels stay with page positions when pages move', () => {
    const e = opened('organizer')
    expectOk(e.apply('d', { kind: 'movePages', pages: [5], to: 0 }))
    expect(expectOk(e.pageLabels('d')).labels).toEqual(['i', 'ii', '1', '2', '3', '4'])
  })
})
