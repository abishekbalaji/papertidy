import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

const round = (r: readonly number[]): number[] => r.map((v) => Math.round(v))

describe('editing links (M8)', () => {
  it('adds links to a page and to a web address; the viewer’s links follow at once; one undo step each', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    // Read the links first, as the viewer does: MuPDF now has the page cached.
    expect(expectOk(e.pageLinks('d', 0))).toEqual([])
    const [toPage = 0] =
      expectOk(
        e.apply('d', {
          kind: 'addLink',
          page: 0,
          rect: [72, 100, 200, 120],
          target: { kind: 'page', page: 1 }
        })
      ).created ?? []
    const [toWeb = 0] =
      expectOk(
        e.apply('d', {
          kind: 'addLink',
          page: 0,
          rect: [72, 140, 200, 160],
          target: { kind: 'uri', uri: 'https://example.com/a' }
        })
      ).created ?? []
    const viewer = expectOk(e.pageLinks('d', 0))
    expect(
      viewer.map((l) => [
        round(l.rect),
        l.target.kind === 'page' ? l.target.page : l.target.kind === 'uri' ? l.target.uri : '?'
      ])
    ).toEqual([
      [[72, 100, 200, 120], 1],
      [[72, 140, 200, 160], 'https://example.com/a']
    ])
    expect(expectOk(e.editableLinks('d', 0))).toEqual([
      { id: toPage, rect: expect.any(Array) as unknown, target: { kind: 'page', page: 1 } },
      { id: toWeb, rect: expect.any(Array) as unknown, target: { kind: 'uri', uri: 'https://example.com/a' } }
    ])
    expect(expectOk(e.undo('d')).state.redoLabel).toBe('Add Link')
    expect(expectOk(e.pageLinks('d', 0))).toHaveLength(1)
    expectOk(e.redo('d'))
    expect(expectOk(e.pageLinks('d', 0))).toHaveLength(2)
  })

  it('changes where a link goes, moves it, deletes it; refuses unsafe or impossible targets', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const [id = 0] =
      expectOk(
        e.apply('d', {
          kind: 'addLink',
          page: 0,
          rect: [72, 100, 200, 120],
          target: { kind: 'page', page: 1 }
        })
      ).created ?? []
    expectOk(
      e.apply('d', {
        kind: 'editLink',
        page: 0,
        id,
        target: { kind: 'uri', uri: 'mailto:someone@example.com' }
      })
    )
    expect(expectOk(e.editableLinks('d', 0))[0]?.target).toEqual({
      kind: 'uri',
      uri: 'mailto:someone@example.com'
    })
    expect(expectOk(e.editState('d')).undoLabel).toBe('Change Link')
    expectOk(e.apply('d', { kind: 'editLink', page: 0, id, rect: [300, 300, 400, 330] }))
    expect(round(expectOk(e.pageLinks('d', 0))[0]?.rect ?? [])).toEqual([300, 300, 400, 330])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Move Link')
    for (const target of [
      { kind: 'uri', uri: 'javascript:alert(1)' },
      { kind: 'uri', uri: 'file:///etc/passwd' },
      { kind: 'page', page: 7 }
    ] as const)
      expect(e.apply('d', { kind: 'editLink', page: 0, id, target })).toMatchObject({
        ok: false,
        error: { code: 'BAD_LINK' }
      })
    // Survives saving.
    const reopened = new Engine(mupdf)
    expectOk(reopened.open('r', expectOk(e.save('d', 'incremental')).bytes))
    expect(round(expectOk(reopened.pageLinks('r', 0))[0]?.rect ?? [])).toEqual([300, 300, 400, 330])
    expectOk(e.apply('d', { kind: 'deleteLinks', page: 0, ids: [id] }))
    expect(expectOk(e.pageLinks('d', 0))).toEqual([])
    expect(expectOk(e.editableLinks('d', 0))).toEqual([])
    expectOk(e.undo('d'))
    expect(expectOk(e.pageLinks('d', 0))).toHaveLength(1)
  })

  it('lists the links a document already has, and edits them', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('links').bytes()))
    const before = expectOk(e.editableLinks('d', 0))
    expect(before.length).toBeGreaterThan(0)
    const first = before[0]
    if (!first) throw new Error('no links')
    expectOk(e.apply('d', { kind: 'editLink', page: 0, id: first.id, target: { kind: 'page', page: 0 } }))
    expect(expectOk(e.editableLinks('d', 0))[0]?.target).toEqual({ kind: 'page', page: 0 })
    saveForInterop('m8-links.pdf', expectOk(e.save('d', 'full')).bytes)
  })
})
