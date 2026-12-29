import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IdentityStore } from '../../../src/main/stores/identity-store'
import type { Sealer } from '../../../src/main/stores/signature-store'
import { checkNewId, type NewDigitalId } from '../../../src/shared/signing/digital-signatures'

const IDS = join(__dirname, '../../fixtures/identities')
const dir = (): string => join(mkdtempSync(join(tmpdir(), 'papertidy-ids-')), 'identities')
const file = (n: string): Uint8Array => new Uint8Array(readFileSync(join(IDS, n)))

/** A stand-in for safeStorage: a marker plus XOR, so sealed passphrases don't show. */
function fakeSealer(): Sealer & { on: boolean } {
  const s = {
    on: true,
    available: () => s.on,
    seal: (t: string) =>
      Buffer.concat([Buffer.from('SEAL'), Buffer.from(Buffer.from(t, 'utf8').map((b) => b ^ 0x5a))]),
    open: (b: Buffer) => {
      if (b.subarray(0, 4).toString() !== 'SEAL') throw new Error('bad')
      return Buffer.from(b.subarray(4).map((x) => x ^ 0x5a)).toString('utf8')
    }
  }
  return s
}

const NEW: NewDigitalId = {
  name: 'Grace Hopper',
  email: 'grace@example.com',
  organization: 'Navy',
  years: 5,
  passphrase: 'cobol-1959',
  remember: false
}

/** A prepared file with a tiny placeholder is enough to exercise the passphrase path. */
const PREPARED = new TextEncoder().encode(
  `%PDF-1.7\n1 0 obj\n<</ByteRange[0/**********/**********/**********]/Contents<${'0'.repeat(32768)}>>>\nendobj\n%%EOF\n`
)

describe('Digital ID store', () => {
  it('creates a self-signed ID: listed with its certificate, unlocked for the session only', async () => {
    const d = dir()
    const store = new IdentityStore(d, fakeSealer())
    const id = await store.create(NEW, new Date('2026-10-23T10:00:00Z'))
    expect(id).toMatchObject({
      source: 'created',
      remembered: false,
      unlocked: true,
      certificate: {
        commonName: 'Grace Hopper',
        email: 'grace@example.com',
        organization: 'Navy',
        selfSigned: true
      }
    })
    expect(id.certificate.notAfter.slice(0, 4)).toBe('2031')
    expect(readdirSync(d).sort()).toEqual([`${id.id}.p12`, 'index.json'].sort())
    // The index has no passphrase in it.
    expect(readFileSync(join(d, 'index.json'), 'utf8')).not.toContain('cobol')
    // A new session (a restart) doesn't know the passphrase.
    const later = new IdentityStore(d, fakeSealer())
    expect((await later.list()).ids).toMatchObject([{ id: id.id, unlocked: false }])
    expect(await later.sign(id.id, PREPARED, new Date('2026-10-24'))).toBeNull()
    expect(await later.unlock(id.id, 'wrong', false)).toEqual({ ok: false, problem: 'WRONG_PASSPHRASE' })
    expect(await later.unlock(id.id, 'cobol-1959', false)).toMatchObject({ ok: true, id: { unlocked: true } })
    expect(await later.sign(id.id, PREPARED, new Date('2026-10-24'))).toBeInstanceOf(Uint8Array)
  })

  it('remembers a passphrase sealed by the keychain, across sessions, until forgotten', async () => {
    const d = dir()
    const sealer = fakeSealer()
    const id = await new IdentityStore(d, sealer).create({ ...NEW, remember: true })
    expect(id.remembered).toBe(true)
    expect(readFileSync(join(d, 'index.json'), 'utf8')).not.toContain('cobol')
    const later = new IdentityStore(d, sealer)
    expect((await later.list()).ids[0]).toMatchObject({ remembered: true, unlocked: true })
    expect(await later.sign(id.id, PREPARED, new Date())).toBeInstanceOf(Uint8Array)
    await later.forget(id.id)
    expect((await later.list()).ids[0]).toMatchObject({ remembered: false, unlocked: false })
    expect(await later.sign(id.id, PREPARED, new Date())).toBeNull()
  })

  it('without a keychain, nothing is remembered and "Remember" is not offered', async () => {
    const sealer = fakeSealer()
    sealer.on = false
    const store = new IdentityStore(dir(), sealer)
    expect((await store.list()).canRemember).toBe(false)
    const id = await store.create({ ...NEW, remember: true })
    expect(id.remembered).toBe(false)
  })

  it('imports .p12 files that can sign; refuses the others with the reason; the same certificate twice is one ID', async () => {
    const store = new IdentityStore(dir(), fakeSealer())
    const r = await store.import(file('openssl-modern.p12'), 'folio-test', false)
    expect(r).toMatchObject({
      ok: true,
      id: { source: 'imported', certificate: { commonName: 'OpenSSL Modern Test' } }
    })
    // The legacy file holds the same key and certificate.
    const again = await store.import(file('openssl-legacy.p12'), 'folio-test', false)
    expect(again.ok && r.ok && again.id.id === r.id.id).toBe(true)
    expect((await store.list()).ids).toHaveLength(1)
    expect(await store.import(file('openssl-ec.p12'), 'folio-test', false)).toEqual({
      ok: false,
      problem: 'UNSUPPORTED_KEY'
    })
    expect(await store.import(file('openssl-cert-only.p12'), 'folio-test', false)).toEqual({
      ok: false,
      problem: 'NO_PRIVATE_KEY'
    })
    expect(await store.import(file('openssl-modern.p12'), 'nope', false)).toEqual({
      ok: false,
      problem: 'WRONG_PASSPHRASE'
    })
    expect(await store.import(new Uint8Array([1, 2, 3]), 'x', false)).toEqual({
      ok: false,
      problem: 'NOT_PKCS12'
    })
    // OpenSSL's test certificate is valid for 10 years from 2026; 2040 is past it.
    expect(
      await store.import(file('openssl-modern.p12'), 'folio-test', false, new Date('2040-01-01'))
    ).toEqual({
      ok: false,
      problem: 'EXPIRED'
    })
  })

  it('exports the certificate without the passphrase; removes an ID and its file', async () => {
    const d = dir()
    const store = new IdentityStore(d, fakeSealer())
    const id = await store.create(NEW)
    const cert = await store.certificate(id.id)
    expect(cert?.name).toBe('Grace Hopper')
    // DER: a SEQUENCE.
    expect(cert?.der[0]).toBe(0x30)
    await store.remove(id.id)
    expect((await store.list()).ids).toEqual([])
    expect(readdirSync(d)).toEqual(['index.json'])
    expect(await store.certificate(id.id)).toBeNull()
  })

  it('refuses to sign with an expired ID', async () => {
    const store = new IdentityStore(dir(), fakeSealer())
    const id = await store.create({ ...NEW, years: 1 }, new Date('2026-10-23'))
    await expect(store.sign(id.id, PREPARED, new Date('2028-01-01'))).rejects.toThrow(/expired/)
  })

  it('a damaged index lists nothing instead of failing', async () => {
    const d = dir()
    const store = new IdentityStore(d, fakeSealer())
    await store.create(NEW)
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(d, 'index.json'), '{not json')
    expect((await store.list()).ids).toEqual([])
  })

  it('checks a new ID’s details', () => {
    expect(checkNewId(NEW)).toBeNull()
    expect(checkNewId({ ...NEW, name: '  ' })).toMatch(/name/)
    expect(checkNewId({ ...NEW, email: 'nope' })).toMatch(/email/)
    expect(checkNewId({ ...NEW, email: '' })).toBeNull()
    expect(checkNewId({ ...NEW, years: 0 })).toMatch(/validity/)
    expect(checkNewId({ ...NEW, years: 21 })).toMatch(/validity/)
    expect(checkNewId({ ...NEW, passphrase: '123' })).toMatch(/passphrase/)
  })
})
