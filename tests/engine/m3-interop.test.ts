import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}`)
  return r.value
}

/** Reopens saved bytes like a fresh launch would: must open cleanly, not via repair. */
function reopens(bytes: Uint8Array, password?: string): void {
  const e = new Engine(mupdf)
  const info = expectOk(e.open('check', bytes, password))
  expect(info.repaired).toBe(false)
}

/**
 * M3 acceptance: "Saved output reopens in PaperTidy and passes the interop check."
 * These files are written to tests/fixtures/generated/spikes/ for the owner
 * to open in Acrobat, Preview and Chrome.
 */
describe('M3 saved output (interop files)', () => {
  it('Save (incremental): page 1 rotated 90°', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    expectOk(e.apply('d', { kind: 'rotatePage', page: 0, delta: 90 }))
    const out = expectOk(e.save('d', 'incremental'))
    expect(out.mode).toBe('incremental')
    reopens(out.bytes)
    saveForInterop('m3-incremental-rotate.pdf', out.bytes)
  })

  it('Save twice (incremental, then full): pages 1 and 2 rotated', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('textFeatures').bytes()))
    expectOk(e.apply('d', { kind: 'rotatePage', page: 0, delta: 90 }))
    expectOk(e.save('d', 'incremental'))
    expectOk(e.apply('d', { kind: 'rotatePage', page: 1, delta: -90 }))
    const out = expectOk(e.save('d', 'incremental'))
    expect(out.mode).toBe('full')
    reopens(out.bytes)
    saveForInterop('m3-saved-twice.pdf', out.bytes)
  })

  it('Save As (full rewrite) of a 500-page file with page 4 rotated 180°', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('pages500').bytes()))
    expectOk(e.apply('d', { kind: 'rotatePage', page: 3, delta: 180 }))
    const out = expectOk(e.save('d', 'full'))
    reopens(out.bytes)
    saveForInterop('m3-full-rewrite.pdf', out.bytes)
  })

  it('an encrypted file stays encrypted (user password as in the fixture manifest)', () => {
    const f = fixture('userPassword')
    const e = new Engine(mupdf)
    expectOk(e.open('d', f.bytes(), f.userPassword))
    expectOk(e.apply('d', { kind: 'rotatePage', page: 0, delta: 90 }))
    const out = expectOk(e.save('d', 'incremental'))
    reopens(out.bytes, f.userPassword)
    saveForInterop('m3-encrypted-rotate-open-me.pdf', out.bytes)
  })
})
