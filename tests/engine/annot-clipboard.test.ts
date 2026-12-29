import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'

// M21 spike S85: annotations copied through a one-page PDF keep their
// appearance, in another document (another engine: another worker), and
// land where they were or where asked.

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

/** Each annotation's type and whether it has an appearance stream, read from saved bytes. */
function appearances(bytes: Uint8Array): { type: string; ap: boolean; nm: string }[] {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  const out = (doc.loadPage(0) as Mupdf.PDFPage).getAnnotations().map((a) => {
    const o = a.getObject()
    return { type: a.getType(), ap: o.get('AP').isDictionary(), nm: o.get('NM').toString() }
  })
  doc.destroy()
  return out
}

describe('copy and paste annotations (M21, S85)', () => {
  it('into another document: same types, same places, appearances kept, new names; one undo step', () => {
    const from = opened('annotated')
    const source = expectOk(from.pageAnnotations('d', 0)).filter((a) => a.inReplyTo === null)
    const copy = expectOk(
      from.copyAnnotations(
        'd',
        0,
        source.map((a) => a.id)
      )
    )
    expect(copy?.count).toBe(source.length)

    const to = opened('simple')
    const r = expectOk(
      to.apply('d', {
        kind: 'pasteAnnotations',
        page: 0,
        data: copy?.bytes ?? new Uint8Array(),
        at: null,
        count: copy?.count ?? 0
      })
    )
    expect(r.created).toHaveLength(source.length)
    const pasted = expectOk(to.pageAnnotations('d', 0))
    expect(pasted.map((a) => a.type)).toEqual(source.map((a) => a.type))
    for (const [i, a] of pasted.entries()) {
      const s = source[i]
      expect(a.rect.map(Math.round)).toEqual(s?.rect.map(Math.round))
      expect(a.color).toEqual(s?.color)
      expect(a.contents).toEqual(s?.contents)
    }
    expect(expectOk(to.editState('d')).undoLabel).toBe('Paste Annotations')

    // Saved: every copy carries its appearance and a name of its own.
    const saved = appearances(expectOk(to.save('d', 'full')).bytes)
    const original = appearances(expectOk(from.save('d', 'full')).bytes).filter((a) => a.type !== 'Popup')
    expect(
      saved
        .filter((a) => a.type !== 'Popup')
        .every((a) => a.ap || original.find((o) => o.type === a.type)?.ap === false)
    ).toBe(true)
    const names = new Set(original.map((a) => a.nm))
    expect(saved.every((a) => !names.has(a.nm))).toBe(true)

    expectOk(to.undo('d'))
    expect(expectOk(to.pageAnnotations('d', 0))).toEqual([])
  })

  it('at a given place (kept on the page), and twice on the same page', () => {
    const e = opened('annotated')
    const square = expectOk(e.pageAnnotations('d', 0)).find((a) => a.type === 'Square')
    if (!square) throw new Error('no square')
    const copy = expectOk(e.copyAnnotations('d', 0, [square.id]))
    if (!copy) throw new Error('no copy')
    const w = square.rect[2] - square.rect[0]
    const r = expectOk(
      e.apply('d', { kind: 'pasteAnnotations', page: 0, data: copy.bytes, at: [300, 400], count: 1 })
    )
    const id = r.created?.[0]
    const pasted = expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === id)
    expect(pasted?.rect[0]).toBeCloseTo(300, 0)
    expect(pasted?.rect[1]).toBeCloseTo(400, 0)
    expect((pasted?.rect[2] ?? 0) - (pasted?.rect[0] ?? 0)).toBeCloseTo(w, 0)

    // Past the page's edge: kept on it.
    const r2 = expectOk(
      e.apply('d', { kind: 'pasteAnnotations', page: 0, data: copy.bytes, at: [5000, 5000], count: 1 })
    )
    const edge = expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === r2.created?.[0])
    expect(edge?.rect[2]).toBeLessThanOrEqual(612.5)
    expect(edge?.rect[3]).toBeLessThanOrEqual(792.5)
  })

  it('leaves out what can’t be copied; nothing to copy is null', () => {
    const e = opened('forms')
    const widgets = expectOk(e.pageAnnotations('d', 0)).map((a) => a.id)
    expect(expectOk(e.copyAnnotations('d', 0, widgets))).toBeNull()
    expect(
      e.apply('d', { kind: 'pasteAnnotations', page: 9, data: new Uint8Array([1]), at: null, count: 1 })
    ).toMatchObject({
      ok: false
    })
  })
})
