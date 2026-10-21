import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/load-mupdf'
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

describe('pageAnnotations (M4 model)', () => {
  it('reads every annotation of the annotated fixture with its geometry and properties', () => {
    const e = opened('annotated')
    const list = expectOk(e.pageAnnotations('d', 0))
    expect(list.map((a) => a.type)).toEqual(fixture('annotated').expect?.['annotationTypes'])
    const [hl, ink, sq, ft, note, reply, stamp] = list
    expect(hl).toMatchObject({ type: 'Highlight', author: 'Fixture', color: [1, 1, 0], editable: true })
    expect(hl?.quads?.length).toBeGreaterThan(0)
    expect(ink?.ink?.[0]).toHaveLength(4)
    expect(ink?.color).toEqual([0, 0, 1])
    expect(sq?.color).toEqual([1, 0, 0])
    expect(ft).toMatchObject({
      type: 'FreeText',
      contents: 'Free text note',
      font: { name: 'Helv', size: 12 }
    })
    expect(note).toMatchObject({ type: 'Text', contents: 'Sticky note', inReplyTo: null })
    expect(reply?.inReplyTo).toBe(note?.id)
    expect(stamp).toMatchObject({ type: 'Stamp', icon: 'Approved' })
    // Ids are object numbers: unique and positive.
    const ids = list.map((a) => a.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id > 0)).toBe(true)
    // Geometry is page space: inside the Letter page.
    for (const a of list) {
      expect(a.rect[0]).toBeGreaterThanOrEqual(0)
      expect(a.rect[3]).toBeLessThanOrEqual(792)
    }
  })

  it('a page without annotations gives an empty list; bad pages are refused', () => {
    const e = opened('simple')
    expect(expectOk(e.pageAnnotations('d', 0))).toEqual([])
    expect(e.pageAnnotations('d', 99)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_PAGE' } })
  })
})

describe('what each edit changed (per-page versions, M4)', () => {
  it('apply, undo and redo report the pages of that step; rotation also moves text', () => {
    const e = opened('pages500')
    const a = expectOk(e.apply('d', { kind: 'rotatePage', page: 3, delta: 90 }))
    expect(a.change).toEqual({ pages: [3], text: true })
    const b = expectOk(e.apply('d', { kind: 'rotatePage', page: 7, delta: 90 }))
    expect(b.change).toEqual({ pages: [7], text: true })
    expect(expectOk(e.undo('d')).change.pages).toEqual([7])
    expect(expectOk(e.undo('d')).change.pages).toEqual([3])
    expect(expectOk(e.redo('d')).change.pages).toEqual([3])
    // A new step replaces the redo history: redoing it reports the new step's page.
    expectOk(e.apply('d', { kind: 'rotatePage', page: 9, delta: 90 }))
    expectOk(e.undo('d'))
    expect(expectOk(e.redo('d')).change.pages).toEqual([9])
  })

  it('undo with nothing to undo changes nothing and keeps the version', () => {
    const e = opened('simple')
    const r = expectOk(e.undo('d'))
    expect(r.change.pages).toEqual([])
    expect(r.state.version).toBe(1)
  })
})
