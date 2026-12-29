import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { verifySignatures } from '../../src/engine/signing/verify-signatures'
import { createSelfSignedIdentity, signPrepared } from '../../src/main/services/signing'
import type { SignatureDetails } from '../../src/shared/signing/digital-signatures'
import type { EditCommand, EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
let p12: Uint8Array
const PASS = 'folio-test'

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  p12 = (await createSelfSignedIdentity({ name: 'Grace Hopper', years: 5, passphrase: PASS })).p12
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

const details = (): SignatureDetails => ({
  name: 'Grace Hopper',
  reason: 'I approve this document',
  location: null,
  contactInfo: null,
  signingTime: new Date().toISOString(),
  dateText: 'today',
  image: null
})

const note = (y: number): EditCommand => ({
  kind: 'addAnnotations',
  items: [
    {
      page: 0,
      spec: {
        type: 'Text',
        at: [400, y],
        icon: 'Note',
        author: 'T',
        color: [1, 0.8, 0],
        opacity: 1,
        contents: 'n'
      }
    }
  ]
})

async function signedFrom(e: Engine, target: Parameters<Engine['prepareSignature']>[1]): Promise<Uint8Array> {
  const prepared = expectOk(e.prepareSignature('d', target, details()))
  return signPrepared(prepared, p12, PASS, new Date())
}

describe('signing a document (M9)', () => {
  it('unsaved edits are part of what is signed; the engine’s document is left as it was', async () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    expectOk(e.apply('d', note(100)))
    const before = expectOk(e.editState('d'))
    const signed = await signedFrom(e, { kind: 'new', page: 0, rect: [72, 600, 312, 672] })
    expect(expectOk(e.editState('d')).dirty).toBe(before.dirty)
    const [f] = await verifySignatures(signed, [])
    expect(f?.signed).toMatchObject({ integrity: 'intact', coversWholeFile: true, changes: [] })
    const re = new Engine(mupdf)
    const info = expectOk(re.open('r', signed))
    expect(info.signatures).toBe(1)
    expect(expectOk(re.pageAnnotations('r', 0)).some((a) => a.type === 'Text')).toBe(true)
  })

  it('after the session’s incremental save is used, the base is a full save; it still signs', async () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    expectOk(e.apply('d', note(100)))
    expect(expectOk(e.save('d', 'incremental')).mode).toBe('incremental')
    expectOk(e.apply('d', note(140)))
    const signed = await signedFrom(e, { kind: 'new', page: 1, rect: [72, 72, 312, 144] })
    const [f] = await verifySignatures(signed, [])
    expect(f?.signed?.integrity).toBe('intact')
    expect(f?.page).toBe(1)
  })

  it('signs an empty field; a signed field, a text field, a bad box and an encrypted file are refused', async () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('forms').bytes()))
    const fields = expectOk(e.pageFields('d', 0))
    const sig = fields.find((f) => f.kind === 'signature')
    const text = fields.find((f) => f.kind === 'text')
    if (!sig || !text) throw new Error('fixture')
    expect(sig.value).toBe('')
    const bad = (target: Parameters<Engine['prepareSignature']>[1]): string | null => {
      const r = e.prepareSignature('d', target, details())
      return r.ok ? null : r.error.code
    }
    expect(bad({ kind: 'field', page: 0, widget: text.id })).toBe('NOT_A_SIGNATURE_FIELD')
    expect(bad({ kind: 'field', page: 0, widget: 999_999 })).toBe('FIELD_NOT_FOUND')
    expect(bad({ kind: 'new', page: 0, rect: [10, 10, 12, 12] })).toBe('BAD_VALUE')
    expect(bad({ kind: 'new', page: 9, rect: [10, 10, 100, 100] })).toBe('NO_SUCH_PAGE')

    const signed = await signedFrom(e, { kind: 'field', page: 0, widget: sig.id })
    const re = new Engine(mupdf)
    expectOk(re.open('d', signed))
    const after = expectOk(re.pageFields('d', 0)).find((f) => f.id === sig.id)
    expect(after?.value).toBe('signed')
    const r = re.prepareSignature('d', { kind: 'field', page: 0, widget: sig.id }, details())
    expect(r.ok ? null : r.error.code).toBe('ALREADY_SIGNED')

    const enc = new Engine(mupdf)
    expectOk(enc.open('d', fixture('userPassword').bytes(), fixture('userPassword').userPassword))
    const er = enc.prepareSignature('d', { kind: 'new', page: 0, rect: [72, 72, 300, 140] }, details())
    expect(er.ok ? null : er.error.code).toBe('SIGN_ENCRYPTED')
  })

  it('a signed form: filling and saving keeps the signature; Reset Form leaves it; a signed field can’t be deleted', async () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('forms').bytes()))
    const sig = expectOk(e.pageFields('d', 0)).find((f) => f.kind === 'signature')
    if (!sig) throw new Error('fixture')
    const signed = await signedFrom(e, { kind: 'field', page: 0, widget: sig.id })

    const s = new Engine(mupdf)
    expectOk(s.open('s', signed))
    const name = expectOk(s.pageFields('s', 0)).find((f) => f.name === 'name')
    if (!name) throw new Error('fixture')
    expectOk(s.apply('s', { kind: 'setFieldValue', page: 0, id: name.id, value: 'Grace' }))
    expectOk(s.apply('s', { kind: 'resetForm' }))
    expect(expectOk(s.pageFields('s', 0)).find((f) => f.id === sig.id)?.value).toBe('signed')
    expect(expectOk(s.pageFields('s', 0)).find((f) => f.id === name.id)?.value).toBe('')
    const del = s.apply('s', { kind: 'deleteFields', page: 0, ids: [sig.id] })
    expect(del.ok ? null : del.error.code).toBe('ALREADY_SIGNED')
    const saved = expectOk(s.save('s', 'incremental'))
    expect(saved.mode).toBe('incremental')
    const [f] = (await verifySignatures(saved.bytes, [])).filter((x) => x.signed)
    expect(f?.signed).toMatchObject({ integrity: 'intact', coversWholeFile: false, changes: ['forms'] })
  })

  it('the engine verifies the file it opened once, and reports fields where they are now', async () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('signedTwice').bytes()))
    const first = expectOk(await e.signatures('d', []))
    expect(first.map((f) => [f.name, f.page, f.signed?.integrity])).toEqual([
      ['Signature 1', 0, 'intact'],
      ['Signature 2', 1, 'intact']
    ])
    // An edit moves nothing here; asking again re-reads the fields only.
    expectOk(e.apply('d', note(100)))
    expect(expectOk(await e.signatures('d', [])).map((f) => f.signed?.integrity)).toEqual([
      'intact',
      'intact'
    ])
  })
})
