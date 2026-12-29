import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, looksLikePdf, MAX_RENDER_PIXELS, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { makePdf } from '../support/make-pdf'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null) // keep repair warnings out of test output
})

function expectOk<T>(r: { ok: true; value: T } | { ok: false; error: { code: string; detail?: string } }): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

describe('open', () => {
  it('reports page count, title and permissions', () => {
    const engine = new Engine(mupdf)
    const info = expectOk(engine.open('d1', makePdf(mupdf, [{ text: 'a' }, { text: 'b' }])))
    expect(info).toMatchObject({
      docId: 'd1',
      pageCount: 2,
      encrypted: false,
      authenticatedAs: 'none',
      repaired: false,
      signatures: 0
    })
    expect(info.permissions.print).toBe(true)
  })

  it('accepts ArrayBuffer input', () => {
    const bytes = makePdf(mupdf, [{}])
    const engine = new Engine(mupdf)
    expect(engine.open('d', bytes.slice().buffer).ok).toBe(true)
  })

  describe('encrypted', () => {
    let enc: Uint8Array
    beforeAll(() => {
      enc = makePdf(mupdf, [{ text: 'secret' }], 'encrypt=aes-256,user-password=user,owner-password=owner')
    })

    it('requires a password', () => {
      const r = new Engine(mupdf).open('d', enc)
      expect(r).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
    })

    it('rejects a wrong password', () => {
      expect(new Engine(mupdf).open('d', enc, 'nope')).toMatchObject({
        ok: false,
        error: { code: 'WRONG_PASSWORD' }
      })
    })

    it('opens with the user or owner password', () => {
      const asUser = expectOk(new Engine(mupdf).open('d', enc, 'user'))
      expect(asUser).toMatchObject({ encrypted: true, authenticatedAs: 'user', pageCount: 1 })
      const asOwner = expectOk(new Engine(mupdf).open('d', enc, 'owner'))
      expect(asOwner.authenticatedAs).toBe('owner')
    })

    it('opens owner-restricted files with no user password', () => {
      const restricted = makePdf(mupdf, [{}], 'encrypt=aes-256,owner-password=owner,permissions=0')
      const info = expectOk(new Engine(mupdf).open('d', restricted))
      expect(info).toMatchObject({ encrypted: true, authenticatedAs: 'none' })
      expect(info.permissions).toMatchObject({ print: false, edit: false, copy: false })
      const asOwner = expectOk(new Engine(mupdf).open('d', restricted, 'owner'))
      expect(asOwner.authenticatedAs).toBe('owner')
      expect(asOwner.permissions.print).toBe(true)
    })

    it('does not keep a document that failed to authenticate', () => {
      const engine = new Engine(mupdf)
      engine.open('d', enc, 'nope')
      expect(engine.openDocIds()).toEqual([])
      expect(engine.renderPage('d', 0, 1, 0)).toMatchObject({
        ok: false,
        error: { code: 'NO_SUCH_DOCUMENT' }
      })
    })
  })

  it.each([
    ['garbage', new TextEncoder().encode('this is not a pdf'), 'NOT_A_PDF'],
    ['empty', new Uint8Array(0), 'NOT_A_PDF'],
    ['header only', new TextEncoder().encode('%PDF-1.7\n'), 'CORRUPT']
  ])('rejects %s input with %s', (_name, bytes, code) => {
    expect(new Engine(mupdf).open('d', bytes)).toMatchObject({ ok: false, error: { code } })
  })

  it('reports a truncated file as an error, not a crash', () => {
    const full = makePdf(mupdf, [{ text: 'x' }])
    const r = new Engine(mupdf).open('d', full.slice(0, Math.floor(full.length * 0.6)))
    if (r.ok) expect(r.value.repaired).toBe(true)
    else expect(r.error.code).toBe('CORRUPT')
  })
})

describe('renderPage', () => {
  it('renders RGBA at scale with an opaque white background and dark text', () => {
    const engine = new Engine(mupdf)
    expectOk(engine.open('d', makePdf(mupdf, [{ text: 'Hello Folio' }])))
    const page = expectOk(engine.renderPage('d', 0, 2, 0))
    expect([page.width, page.height]).toEqual([1224, 1584])
    expect(page.pixels.length).toBe(1224 * 1584 * 4)
    expect([...page.pixels.subarray(0, 4)]).toEqual([255, 255, 255, 255])
    let darkest = 255
    for (let i = 0; i < page.pixels.length; i += 4) darkest = Math.min(darkest, page.pixels[i] ?? 255)
    expect(darkest).toBeLessThan(64)
  })

  it('swaps dimensions for 90° view rotation', () => {
    const engine = new Engine(mupdf)
    expectOk(engine.open('d', makePdf(mupdf, [{}])))
    const page = expectOk(engine.renderPage('d', 0, 1, 90))
    expect([page.width, page.height]).toEqual([792, 612])
  })

  it('returned pixels survive further engine work (copied out of the WASM heap)', () => {
    const engine = new Engine(mupdf)
    expectOk(engine.open('d', makePdf(mupdf, [{ text: 'A' }, {}])))
    const first = expectOk(engine.renderPage('d', 0, 1, 0))
    const snapshot = first.pixels.slice()
    expectOk(engine.renderPage('d', 1, 3, 0))
    // Byte compare: deep-equal on millions of elements is slow enough to time out.
    const bytes = (a: Uint8ClampedArray): Buffer => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
    expect(bytes(first.pixels).equals(bytes(snapshot))).toBe(true)
  })

  it('refuses renders above the pixel budget instead of exhausting memory', () => {
    const engine = new Engine(mupdf)
    expectOk(engine.open('d', makePdf(mupdf, [{}])))
    const scale = Math.sqrt(MAX_RENDER_PIXELS / (612 * 792)) * 1.1
    expect(engine.renderPage('d', 0, scale, 0)).toMatchObject({
      ok: false,
      error: { code: 'RENDER_TOO_LARGE' }
    })
  })

  it('validates page index and document id', () => {
    const engine = new Engine(mupdf)
    expectOk(engine.open('d', makePdf(mupdf, [{}])))
    expect(engine.renderPage('d', 1, 1, 0)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_PAGE' } })
    expect(engine.renderPage('d', -1, 1, 0)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_PAGE' } })
    expect(engine.renderPage('x', 0, 1, 0)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_DOCUMENT' } })
  })

  it('reports page sizes in points', () => {
    const engine = new Engine(mupdf)
    expectOk(
      engine.open(
        'd',
        makePdf(mupdf, [
          { width: 595, height: 842 },
          { width: 612, height: 792, rotate: 90 }
        ])
      )
    )
    expect(expectOk(engine.pageSize('d', 0))).toEqual({ width: 595, height: 842 })
    // /Rotate 90 is applied: MuPDF page space is the rotated page.
    expect(expectOk(engine.pageSize('d', 1))).toEqual({ width: 792, height: 612 })
  })
})

describe('close', () => {
  it('frees the document', () => {
    const engine = new Engine(mupdf)
    expectOk(engine.open('d', makePdf(mupdf, [{}])))
    engine.close('d')
    expect(engine.info('d')).toMatchObject({ ok: false, error: { code: 'NO_SUCH_DOCUMENT' } })
  })
})

describe('looksLikePdf', () => {
  it('finds the header within the first KiB', () => {
    const junk = new Uint8Array(500).fill(0x20)
    const withHeader = new Uint8Array([...junk, ...new TextEncoder().encode('%PDF-1.4')])
    expect(looksLikePdf(withHeader)).toBe(true)
    expect(looksLikePdf(new Uint8Array(2000).fill(0x20))).toBe(false)
  })
})

describe('searchPages', () => {
  it('finds matches in a page range, case-insensitive by default', () => {
    const engine = new Engine(mupdf)
    expectOk(
      engine.open('d', makePdf(mupdf, [{ text: 'Alpha beta' }, { text: 'beta gamma' }, { text: 'BETA' }]))
    )
    const all = expectOk(engine.searchPages('d', 'beta', 0, 3))
    expect(all.map((h) => h.page)).toEqual([0, 1, 2])
    expect(all[0]?.quads).toHaveLength(1)
    expect(expectOk(engine.searchPages('d', 'beta', 1, 2)).map((h) => h.page)).toEqual([1])
    expect(
      expectOk(engine.searchPages('d', 'BETA', 0, 3, { caseSensitive: true })).map((h) => h.page)
    ).toEqual([2])
    expect(expectOk(engine.searchPages('d', 'g.mma', 0, 3, { regexp: true })).map((h) => h.page)).toEqual([1])
    expect(expectOk(engine.searchPages('d', 'beta', 2, 99))).toHaveLength(1)
    expect(expectOk(engine.searchPages('d', '', 0, 3))).toEqual([])
  })
})
