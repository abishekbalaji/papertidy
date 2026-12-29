import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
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

function opened(name: string, password?: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes(), password))
  return e
}

const rotate = (e: Engine, page: number, delta: 90 | -90 = 90) =>
  expectOk(e.apply('d', { kind: 'rotatePage', page, delta })).state

/** /Rotate of each page after reopening saved bytes. */
function rotations(bytes: Uint8Array, password?: string): number[] {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('not a PDF')
  if (password) doc.authenticatePassword(password)
  const out: number[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const r = doc.findPage(i).getInheritable('Rotate')
    out.push(r.isNumber() ? r.asNumber() : 0)
  }
  return out
}

describe('commands, undo and redo (journal, D-005)', () => {
  it('rotate page changes /Rotate and page size; undo and redo restore them', () => {
    const e = opened('simple')
    expect(expectOk(e.pageSize('d', 0))).toEqual({ width: 612, height: 792 })
    const s1 = rotate(e, 0)
    expect(expectOk(e.pageSize('d', 0))).toEqual({ width: 792, height: 612 })
    expect(s1).toMatchObject({
      canUndo: true,
      canRedo: false,
      undoLabel: 'Rotate Page',
      redoLabel: null,
      dirty: true
    })
    const s2 = expectOk(e.undo('d')).state
    expect(expectOk(e.pageSize('d', 0))).toEqual({ width: 612, height: 792 })
    expect(s2).toMatchObject({ canUndo: false, canRedo: true, redoLabel: 'Rotate Page', dirty: false })
    expectOk(e.redo('d'))
    expect(expectOk(e.pageSize('d', 0))).toEqual({ width: 792, height: 612 })
  })

  it('every change bumps the version', () => {
    const e = opened('simple')
    const v0 = expectOk(e.editState('d')).version
    const v1 = rotate(e, 0).version
    const v2 = expectOk(e.undo('d')).state.version
    expect(v1).toBeGreaterThan(v0)
    expect(v2).toBeGreaterThan(v1)
  })

  it('four quarter turns come back to 0; -90 from 0 gives 270', () => {
    const e = opened('simple')
    for (let i = 0; i < 4; i++) rotate(e, 1)
    rotate(e, 0, -90)
    expect(rotations(expectOk(e.save('d', 'full')).bytes)).toEqual([270, 0])
  })

  it('rejects pages that do not exist', () => {
    const e = opened('simple')
    expect(e.apply('d', { kind: 'rotatePage', page: 9, delta: 90 })).toMatchObject({
      ok: false,
      error: { code: 'NO_SUCH_PAGE' }
    })
    expect(expectOk(e.editState('d')).canUndo).toBe(false)
  })

  it('invalidates cached page text after an edit', () => {
    const e = opened('simple')
    const before = expectOk(e.pageText('d', 0)).lines[0]?.quads.slice(0, 2)
    rotate(e, 0)
    const after = expectOk(e.pageText('d', 0)).lines[0]?.quads.slice(0, 2)
    expect(after).not.toEqual(before)
  })
})

describe('dirty tracking', () => {
  it('is clean after open and after markSaved; undoing back to the saved point is clean again', () => {
    const e = opened('simple')
    expect(expectOk(e.editState('d')).dirty).toBe(false)
    rotate(e, 0)
    const saved = expectOk(e.save('d', 'incremental'))
    expect(expectOk(e.editState('d')).dirty).toBe(true) // not on disk yet
    expect(expectOk(e.markSaved('d', saved.position)).dirty).toBe(false)
    rotate(e, 1)
    expect(expectOk(e.editState('d')).dirty).toBe(true)
    expect(expectOk(e.undo('d')).state.dirty).toBe(false)
    expect(expectOk(e.undo('d')).state.dirty).toBe(true) // before the save
    expect(expectOk(e.markDirty('d')).dirty).toBe(true)
  })
})

describe('saving (S5 follow-up)', () => {
  it('incremental save keeps the original bytes as a prefix', () => {
    const original = fixture('simple').bytes()
    const e = opened('simple')
    rotate(e, 0)
    const first = expectOk(e.save('d', 'incremental'))
    expect(first.mode).toBe('incremental')
    expect(Buffer.from(first.bytes.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true)
    expect(rotations(first.bytes)).toEqual([90, 0])
    expect(mupdf.Document.openDocument(first.bytes, 'application/pdf').asPDF()?.countVersions()).toBe(2)
  })

  it('later saves of the same document are full rewrites and stay valid; undo still works after saving', () => {
    // D-003 quirk: MuPDF's second incremental save writes a stale /Prev.
    const e = opened('simple')
    rotate(e, 0)
    expectOk(e.markSaved('d', expectOk(e.save('d', 'incremental')).position))
    rotate(e, 1)
    const second = expectOk(e.save('d', 'incremental'))
    expect(second.mode).toBe('full')
    expect(rotations(second.bytes)).toEqual([90, 90])
    const reopened = mupdf.Document.openDocument(second.bytes, 'application/pdf').asPDF()
    expect(reopened?.wasRepaired()).toBe(false)
    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(expectOk(e.pageSize('d', 0))).toEqual({ width: 612, height: 792 }) // undo crossed a full save
    const third = expectOk(e.save('d', 'full'))
    expect(rotations(third.bytes)).toEqual([0, 0])
    expect(mupdf.Document.openDocument(third.bytes, 'application/pdf').asPDF()?.wasRepaired()).toBe(false)
  })

  it('a full save (Save a Copy, recovery) doesn’t stop the next save from being incremental', () => {
    const original = fixture('simple').bytes()
    const e = opened('simple')
    rotate(e, 0)
    expect(expectOk(e.save('d', 'full')).mode).toBe('full')
    rotate(e, 1)
    const inc = expectOk(e.save('d', 'incremental'))
    expect(inc.mode).toBe('incremental')
    expect(Buffer.from(inc.bytes.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true)
    expect(rotations(inc.bytes)).toEqual([90, 90])
    expect(mupdf.Document.openDocument(inc.bytes, 'application/pdf').asPDF()?.wasRepaired()).toBe(false)
  })

  it('full save rewrites the file with the edits', () => {
    const e = opened('pages500')
    rotate(e, 3)
    const full = expectOk(e.save('d', 'full'))
    expect(full.mode).toBe('full')
    const doc = mupdf.Document.openDocument(full.bytes, 'application/pdf').asPDF()
    expect(doc?.countVersions()).toBe(1)
    expect(rotations(full.bytes)[3]).toBe(90)
  })

  it('a repaired file falls back to a full save', () => {
    const e = new Engine(mupdf)
    const r = e.open('d', fixture('truncated').bytes())
    if (!r.ok) return // too broken to open: nothing to save
    expect(r.value.repaired).toBe(true)
    expect(expectOk(e.save('d', 'incremental')).mode).toBe('full')
  })

  it('encrypted documents stay encrypted with the same passwords (incremental and full)', () => {
    const f = fixture('userPassword')
    const e = opened('userPassword', f.userPassword)
    rotate(e, 0)
    for (const mode of ['incremental', 'full'] as const) {
      const out = expectOk(e.save('d', mode))
      const check = new Engine(mupdf)
      expect(check.open('x', out.bytes)).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
      expect(check.open('x', out.bytes, f.userPassword)).toMatchObject({
        ok: true,
        value: { encrypted: true }
      })
      expect(rotations(out.bytes, f.userPassword)).toEqual([90])
    }
  })
})

describe('permissions', () => {
  it('owner-restricted documents refuse page changes unless opened with the owner password', () => {
    const f = fixture('ownerRestricted')
    const restricted = opened('ownerRestricted')
    expect(restricted.apply('d', { kind: 'rotatePage', page: 0, delta: 90 })).toMatchObject({
      ok: false,
      error: { code: 'PERMISSION_DENIED' }
    })
    const owner = opened('ownerRestricted', f.ownerPassword)
    rotate(owner, 0)
    const out = expectOk(owner.save('d', 'incremental'))
    // Still restricted for everyone else after saving.
    const check = new Engine(mupdf)
    expect(check.open('x', out.bytes)).toMatchObject({
      ok: true,
      value: { encrypted: true, permissions: { edit: false } }
    })
  })
})
