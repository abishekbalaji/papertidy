import { rootCertificates } from 'node:tls'
import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { verifySignatures } from '../../src/engine/signing/verify-signatures'
import {
  overallVerdict,
  signatureVerdict,
  type SignatureField,
  type SignedInfo
} from '../../src/shared/signing/digital-signatures'
import { fixture } from '../support/fixtures'
import { openPdf } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const NODE_ROOTS = rootCertificates.map(
  (pem) => new Uint8Array(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64'))
)
const TEST_ROOT = (): Uint8Array => fixture('testRootCa').bytes()

async function signed(name: string, roots: readonly Uint8Array[] = NODE_ROOTS): Promise<SignedInfo[]> {
  return (await verifySignatures(fixture(name).bytes(), roots)).flatMap((f) => (f.signed ? [f.signed] : []))
}

describe('signature verification (M9)', () => {
  it('a PaperTidy-signed file: intact, self-signed, covers the whole file, with its details', async () => {
    const fields = await verifySignatures(fixture('signed').bytes(), NODE_ROOTS)
    expect(fields).toHaveLength(1)
    const f = fields[0] as SignatureField
    expect(f.page).toBe(0)
    expect(f.rect?.map(Math.round)).toEqual([72, 600, 312, 672])
    expect(f.signed).toMatchObject({
      signerName: 'Grace Hopper',
      signingTime: '2026-10-23T10:00:00.000Z',
      reason: 'I approve this document',
      location: 'Test fixture',
      subFilter: 'adbe.pkcs7.detached',
      revision: 1,
      coversWholeFile: true,
      integrity: 'intact',
      problem: null,
      trust: 'selfSigned',
      certificateValidAtSigning: true,
      changes: [],
      certificate: { commonName: 'Grace Hopper', email: 'grace@example.com', selfSigned: true },
      chain: []
    })
    expect(f.signed?.certificate?.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    const v = signatureVerdict(f.signed as SignedInfo)
    expect(v.level).toBe('caution')
    expect(v.lines.join(' ')).toContain('self-signed')
    expect(overallVerdict(fields)).toEqual({
      level: 'caution',
      text: 'Signed by Grace Hopper · valid, signer not confirmed'
    })
  })

  it('a chain to a CA: untrusted without its root, trusted with it; the root is listed', async () => {
    const [plain] = await signed('signedChained')
    expect(plain).toMatchObject({
      integrity: 'intact',
      trust: 'untrusted',
      certificate: { commonName: 'Ada Lovelace', issuer: 'Folio Test Root CA', selfSigned: false },
      chain: [{ commonName: 'Folio Test Root CA', selfSigned: true }]
    })
    expect(signatureVerdict(plain as SignedInfo).lines.join(' ')).toContain('Folio Test Root CA')
    const [trusted] = await signed('signedChained', [...NODE_ROOTS, TEST_ROOT()])
    expect(trusted?.trust).toBe('trusted')
    expect(signatureVerdict(trusted as SignedInfo)).toMatchObject({ level: 'valid', headline: 'Valid' })
  })

  it('a changed byte inside the signed range: broken', async () => {
    const [s] = await signed('signedTampered')
    expect(s).toMatchObject({ integrity: 'broken', signerName: 'Grace Hopper' })
    expect(signatureVerdict(s as SignedInfo).level).toBe('invalid')
  })

  it('a note added after signing: intact, annotations changed (allowed)', async () => {
    const [s] = await signed('signedAnnotated')
    expect(s).toMatchObject({ integrity: 'intact', coversWholeFile: false, changes: ['annotations'] })
    const v = signatureVerdict(s as SignedInfo)
    expect(v.level).toBe('caution')
    expect(v.lines.join(' ')).toContain('comments or markup (allowed)')
  })

  it('page content replaced after signing: intact bytes, but flagged as changed', async () => {
    const [s] = await signed('signedChanged')
    expect(s).toMatchObject({ integrity: 'intact', changes: ['content'] })
    expect(signatureVerdict(s as SignedInfo)).toMatchObject({
      level: 'invalid',
      headline: 'Changed after signing'
    })
  })

  it('two signatures: the first sees the second as an allowed change; both intact', async () => {
    const both = await signed('signedTwice', [...NODE_ROOTS, TEST_ROOT()])
    expect(both.map((s) => [s.signerName, s.revision, s.integrity, s.coversWholeFile, s.changes])).toEqual([
      ['Grace Hopper', 1, 'intact', false, ['signatures']],
      ['Ada Lovelace', 2, 'intact', true, []]
    ])
  })

  it('an empty signature field is listed, unsigned', async () => {
    const fields = await verifySignatures(fixture('forms').bytes(), NODE_ROOTS)
    expect(fields).toEqual([expect.objectContaining({ name: 'signature', signed: null })])
    expect(overallVerdict(fields)).toBeNull()
  })

  it('a document with no form has no signatures', async () => {
    expect(await verifySignatures(fixture('simple').bytes(), NODE_ROOTS)).toEqual([])
  })

  it('damaged signatures are reported, not thrown: garbage /Contents, a byte range off the file, an unknown format', async () => {
    // Each edit rewrites the signature dictionary in a later incremental update.
    const variant = (fn: (d: Mupdf.PDFDocument, sig: Mupdf.PDFObject) => void): Uint8Array => {
      const d = openPdf(mupdf, fixture('signed').bytes())
      fn(d, d.getTrailer().get('Root', 'AcroForm', 'Fields').get(0).get('V'))
      return d.saveToBuffer('incremental').asUint8Array().slice()
    }
    const cases: [string, Uint8Array, SignedInfo['integrity']][] = [
      [
        'garbage contents',
        variant((d, sig) => {
          sig.put('Contents', d.newByteString(new Uint8Array([1, 2, 3])))
        }),
        'broken'
      ],
      [
        'range off the file',
        variant((_d, sig) => {
          sig.put('ByteRange', [0, 10, 20, 99_999_999])
        }),
        'broken'
      ],
      [
        'negative range',
        variant((_d, sig) => {
          sig.put('ByteRange', [0, -5, 20, 30])
        }),
        'broken'
      ],
      [
        'unknown format',
        variant((d, sig) => {
          sig.put('SubFilter', d.newName('adbe.x509.rsa_sha1'))
        }),
        'unsupported'
      ]
    ]
    for (const [what, bytes, integrity] of cases) {
      const [s] = (await verifySignatures(bytes, NODE_ROOTS)).flatMap((f) => (f.signed ? [f.signed] : []))
      expect(s?.integrity, what).toBe(integrity)
      expect(s?.problem, what).toBeTruthy()
    }
  })
})
