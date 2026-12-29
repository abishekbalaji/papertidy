import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf, save, saveForInterop } from './helpers'
import { slack } from '../support/timing'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function addNote(doc: Mupdf.PDFDocument, text: string): void {
  const a = doc.loadPage(0).createAnnotation('Text')
  a.setRect([500, 100, 520, 120])
  a.setContents(text)
  a.update()
}

// S5: incremental save appends to the original bytes (needed to keep
// signatures valid in M9).
describe('S5 incremental save', () => {
  it('appends an update to a document opened from memory, leaving the original bytes intact', () => {
    const original = fixture('simple').bytes()
    const doc = openPdf(mupdf, original)
    expect(doc.canBeSavedIncrementally()).toBe(true)
    const versionsBefore = doc.countVersions()
    addNote(doc, 'incremental')
    const out = save(doc, 'incremental')

    expect(out.length).toBeGreaterThan(original.length)
    expect(Buffer.from(out.subarray(0, original.length)).equals(Buffer.from(original))).toBe(true)
    const reopened = openPdf(mupdf, out)
    expect(reopened.countVersions()).toBe(versionsBefore + 1)
    expect(
      reopened
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getContents())
    ).toEqual(['incremental'])
    saveForInterop('s5-incremental.pdf', out)
  })

  it('a second incremental save stacks another revision', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    addNote(doc, 'one')
    const v1 = save(doc, 'incremental')
    const doc2 = openPdf(mupdf, v1)
    addNote(doc2, 'two')
    const v2 = save(doc2, 'incremental')
    expect(Buffer.from(v2.subarray(0, v1.length)).equals(Buffer.from(v1))).toBe(true)
    expect(openPdf(mupdf, v2).countVersions()).toBe(openPdf(mupdf, v1).countVersions() + 1)
  })

  it('repaired files report that they cannot be saved incrementally', () => {
    const r = new Engine(mupdf).open('t', fixture('truncated').bytes())
    if (!r.ok) {
      expect(r.error.code).toBe('CORRUPT') // too broken to repair: nothing to save
      return
    }
    const doc = openPdf(mupdf, fixture('truncated').bytes())
    expect(doc.wasRepaired()).toBe(true)
    expect(doc.canBeSavedIncrementally()).toBe(false)
  })

  it('incremental save refuses option combinations that would rewrite history', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    addNote(doc, 'x')
    expect(() => save(doc, 'incremental,garbage')).toThrow(/garbage/i)
  })
})

// PDF permission bits (ISO 32000-1, Table 22). Bits 7-8 and 13-32 must be 1.
const P_BITS = {
  print: 1 << 2,
  edit: 1 << 3,
  copy: 1 << 4,
  annotate: 1 << 5,
  form: 1 << 8,
  accessibility: 1 << 9,
  assemble: 1 << 10,
  'print-hq': 1 << 11
}
function permissionsValue(allowed: (keyof typeof P_BITS)[]): number {
  let p = ~0 & ~0b1111_0011_1100 // all reserved bits set, all permission bits cleared
  p &= ~0b11 // bits 1-2 must be 0
  for (const k of allowed) p |= P_BITS[k]
  return p | 0
}

// S6: encryption via save options.
describe('S6 encryption', () => {
  it('AES-256 with user + owner passwords and restricted permissions', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const P = permissionsValue(['print', 'accessibility'])
    const bytes = save(doc, `encrypt=aes-256,user-password=open-me,owner-password=owner-pw,permissions=${P}`)
    saveForInterop('s6-encrypted-user-open-me.pdf', bytes)

    const engine = new Engine(mupdf)
    expect(engine.open('a', bytes)).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
    expect(engine.open('a', bytes, 'nope')).toMatchObject({ ok: false, error: { code: 'WRONG_PASSWORD' } })

    const asUser = engine.open('a', bytes, 'open-me')
    expect(asUser).toMatchObject({ ok: true, value: { authenticatedAs: 'user', encrypted: true } })
    if (!asUser.ok) return
    expect(asUser.value.permissions).toMatchObject({
      print: true,
      copy: false,
      edit: false,
      annotate: false,
      form: false
    })

    const asOwner = engine.open('b', bytes, 'owner-pw')
    expect(asOwner).toMatchObject({ ok: true, value: { authenticatedAs: 'owner' } })
    if (asOwner.ok) expect(Object.values(asOwner.value.permissions).every(Boolean)).toBe(true)

    const meta = openPdf(mupdf, bytes)
    expect(meta.getMetaData('encryption')).toMatch(/AES/)
  })

  it('removes encryption with encrypt=none (current password required to open first)', () => {
    const enc = fixture('userPassword')
    const doc = openPdf(mupdf, enc.bytes())
    expect(doc.authenticatePassword(enc.userPassword ?? '')).toBeGreaterThan(0)
    const plain = save(doc, 'encrypt=none')
    const r = new Engine(mupdf).open('p', plain)
    expect(r).toMatchObject({ ok: true, value: { encrypted: false } })
  })

  it('changing encryption cannot be done incrementally', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    expect(() => save(doc, 'incremental,encrypt=aes-256,user-password=x')).toThrow(/incremental/i)
  })
})

// S9: MuPDF's journal as the undo/redo backend for in-document edits (D-005).
describe('S9 journal undo/redo', () => {
  it('undoes and redoes annotation, page-rotation and page-reorder operations', () => {
    const doc = openPdf(mupdf, fixture('outline').bytes())
    doc.enableJournal()
    const firstPageText = (): string => doc.loadPage(0).toStructuredText('').asText().split('\n')[0] ?? ''

    doc.beginOperation('Add note')
    addNote(doc, 'journal')
    doc.endOperation()

    doc.beginOperation('Rotate page')
    doc.findPage(0).put('Rotate', 90)
    doc.endOperation()

    doc.beginOperation('Reorder pages')
    doc.rearrangePages([1, 0, 2, 3, 4, 5])
    doc.endOperation()

    expect(doc.getJournal().steps).toEqual(['Add note', 'Rotate page', 'Reorder pages'])
    expect(firstPageText()).toBe('Chapter 2')

    doc.undo()
    expect(firstPageText()).toBe('Chapter 1')
    doc.undo()
    expect(doc.findPage(0).get('Rotate').isNull() || doc.findPage(0).get('Rotate').asNumber() === 0).toBe(
      true
    )
    doc.undo()
    expect(doc.loadPage(0).getAnnotations()).toHaveLength(0)
    expect(doc.canUndo()).toBe(false)

    doc.redo()
    expect(doc.loadPage(0).getAnnotations()).toHaveLength(1)
    doc.redo()
    expect(doc.findPage(0).get('Rotate').asNumber()).toBe(90)

    // Saving mid-history writes the current state, and the result is valid.
    const out = openPdf(mupdf, save(doc, 'compress,garbage'))
    expect(out.loadPage(0).getAnnotations()).toHaveLength(1)
    expect(out.loadPage(0).toStructuredText('').asText()).toContain('Chapter 1')
  })

  it('abandonOperation rolls back objects but leaves loaded pages stale; end + undo is clean', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    doc.enableJournal()
    doc.beginOperation('Oops')
    addNote(doc, 'abandon me')
    doc.abandonOperation()
    // The PDF objects are rolled back, but MuPDF's cached page still lists the
    // annotation until something re-syncs it (quirk in 1.28.1)...
    expect(doc.findPage(0).get('Annots').isNull()).toBe(true)
    expect(doc.loadPage(0).getAnnotations()).toHaveLength(1)
    // ...and nothing of it is saved.
    expect(openPdf(mupdf, save(doc, '')).loadPage(0).getAnnotations()).toHaveLength(0)

    // Cancelling via end + undo also re-syncs the page.
    const doc2 = openPdf(mupdf, fixture('simple').bytes())
    doc2.enableJournal()
    doc2.beginOperation('Cancelled')
    addNote(doc2, 'cancel me')
    doc2.endOperation()
    doc2.undo()
    expect(doc2.loadPage(0).getAnnotations()).toHaveLength(0)
  })
})

// S10 (engine part): per-page search cost on the 1500-page document decides
// whether chunked search can keep render latency under 100 ms.
describe('S10 search cost per page', () => {
  it('searches 1500 pages and reports the per-page cost', () => {
    const doc = openPdf(mupdf, fixture('pages1500').bytes())
    const t0 = performance.now()
    let hits = 0
    for (let i = 0; i < doc.countPages(); i++) {
      const page = doc.loadPage(i)
      hits += page.search('ledger', '').length
      page.destroy()
    }
    const perPage = (performance.now() - t0) / doc.countPages()
    console.log(
      `[S10] search 1500 pages: ${(perPage * 1500).toFixed(0)} ms total, ${perPage.toFixed(2)} ms/page, ${hits} hits`
    )
    expect(hits).toBeGreaterThan(0)
    // Search runs in 25-page chunks (D-010); a chunk must stay well under
    // 100 ms for renders to interleave, even with the machine busy.
    expect(perPage * 25).toBeLessThan(100 * slack)
  })

  it('accepts the documented search options', () => {
    const page = openPdf(mupdf, fixture('simple').bytes()).loadPage(0)
    const n = (needle: string, opts: string): number => page.search(needle, opts).length
    // Default is case-sensitive in 1.28.1.
    expect(n('Hello Folio', '')).toBe(1)
    expect(n('hello papertidy', '')).toBe(0)
    expect(n('HELLO', 'ignore-case')).toBe(1)
    expect(n('qu.ck', 'regexp')).toBe(1)
    expect(n('QU.CK', 'regexp,ignore-case')).toBe(1)
    expect(n('Folió', 'ignore-diacritics')).toBe(1)
  })
})
