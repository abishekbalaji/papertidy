import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { verifySignatures } from '../../src/engine/signing/verify-signatures'
import { createSelfSignedIdentity, signPrepared } from '../../src/main/services/signing'
import type { SignatureDetails } from '../../src/shared/signing/digital-signatures'
import type { EditCommand, EngineResult } from '../../src/shared/engine-types'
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

const note: EditCommand = {
  kind: 'addAnnotations',
  items: [
    {
      page: 1,
      spec: {
        type: 'Text',
        at: [400, 120],
        icon: 'Comment',
        author: 'Reviewer',
        color: [1, 0.8, 0],
        opacity: 1,
        contents: 'Added after signing'
      }
    }
  ]
}

/**
 * The files for the owner's interop check (Acrobat, Preview, Chrome), signed
 * the way the app signs (Engine.prepareSignature, then main's signing):
 *
 * - m9-signed.pdf: a visible signature with a drawn M7 signature, reason
 *   and location. Acrobat: "signed, all signatures are valid" once
 *   m9-signer.cer is trusted; otherwise "validity unknown" with the
 *   document unmodified.
 * - m9-signed-then-annotated.pdf: plus a note saved incrementally (allowed).
 * - m9-tampered.pdf: one signed byte changed: invalid everywhere.
 * - m9-signer.cer: the self-signed certificate, to trust in Acrobat.
 */
describe('M9 interop: signed files', () => {
  it('signs, annotates and tampers with a document; PaperTidy verifies each as expected', async () => {
    const id = await createSelfSignedIdentity({
      name: 'PaperTidy Interop Tester',
      email: 'tester@example.com',
      organization: 'PaperTidy',
      years: 5,
      passphrase: 'folio-test'
    })
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('simple').bytes()))
    const now = new Date()
    const details: SignatureDetails = {
      name: 'PaperTidy Interop Tester',
      reason: 'I approve this document',
      location: 'PaperTidy interop check',
      contactInfo: 'tester@example.com',
      signingTime: now.toISOString(),
      dateText: now.toUTCString(),
      image: {
        type: 'strokes',
        width: 200,
        height: 60,
        strokes: [
          [
            [10, 40],
            [40, 10],
            [70, 50],
            [100, 15],
            [130, 45],
            [190, 20]
          ]
        ],
        color: [0.05, 0.1, 0.6],
        lineWidth: 2.5
      }
    }
    const prepared = expectOk(
      e.prepareSignature('d', { kind: 'new', page: 0, rect: [72, 560, 372, 650] }, details)
    )
    const signed = await signPrepared(prepared, id.p12, 'folio-test', now)
    saveForInterop('m9-signed.pdf', signed)
    saveForInterop('m9-signer.cer', id.certificateDer)

    const a = new Engine(mupdf)
    expectOk(a.open('a', signed))
    expectOk(a.apply('a', note))
    const annotated = expectOk(a.save('a', 'incremental'))
    expect(annotated.mode).toBe('incremental')
    saveForInterop('m9-signed-then-annotated.pdf', annotated.bytes)

    const tampered = signed.slice()
    const at = Buffer.from(tampered).indexOf('/MediaBox[0 0 612', 0, 'latin1')
    expect(at).toBeGreaterThan(0)
    tampered[at + 16] = '3'.charCodeAt(0)
    saveForInterop('m9-tampered.pdf', tampered)

    const one = async (bytes: Uint8Array) => (await verifySignatures(bytes, []))[0]?.signed
    expect(await one(signed)).toMatchObject({
      integrity: 'intact',
      coversWholeFile: true,
      trust: 'selfSigned'
    })
    expect(await one(annotated.bytes)).toMatchObject({ integrity: 'intact', changes: ['annotations'] })
    expect((await one(tampered))?.integrity).toBe('broken')
  })
})
