import type * as Mupdf from 'mupdf'
import type forge from 'node-forge'
import type { MupdfModule } from '../../src/engine/engine'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { prepareSignature } from '../../src/engine/signing/sign-fields'
import { makeCertificate, rsaKeyPair, signPrepared, toP12 } from '../../src/main/services/signing'
import type { SignatureDetails, SignatureTarget } from '../../src/shared/signing/digital-signatures'
import type { FixtureEntry } from './manifest'

/**
 * Signed PDFs (M9): signed by PaperTidy's own code (sign-fields + signing), so
 * the fixtures stay in step with what PaperTidy writes. Keys are made fresh
 * each time; nothing secret is committed.
 */

export const SIGNED_PASSPHRASE = 'folio-test'
const TIME = new Date('2026-10-23T10:00:00Z')
const BOX: SignatureTarget = { kind: 'new', page: 0, rect: [72, 600, 312, 672] }

function details(name: string): SignatureDetails {
  return {
    name,
    reason: 'I approve this document',
    location: 'Test fixture',
    contactInfo: null,
    signingTime: TIME.toISOString(),
    dateText: '23 Oct 2026, 10:00 UTC',
    image: null
  }
}

function open(mupdf: MupdfModule, bytes: Uint8Array): Mupdf.PDFDocument {
  const doc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new Error('fixture bug')
  return doc
}

function withDoc<T>(mupdf: MupdfModule, bytes: Uint8Array, fn: (doc: Mupdf.PDFDocument) => T): T {
  const doc = open(mupdf, bytes)
  try {
    return fn(doc)
  } finally {
    doc.destroy()
  }
}

async function sign(
  mupdf: MupdfModule,
  bytes: Uint8Array,
  p12: Uint8Array,
  name: string,
  target: SignatureTarget = BOX
): Promise<Uint8Array> {
  const prepared = withDoc(mupdf, bytes, (doc) => prepareSignature(doc, target, details(name)))
  return signPrepared(prepared, p12, SIGNED_PASSPHRASE, TIME)
}

const der = (c: forge.pki.Certificate, f: typeof forge): Uint8Array =>
  new Uint8Array(Buffer.from(f.asn1.toDer(f.pki.certificateToAsn1(c)).getBytes(), 'binary'))

type Write = (name: string, file: string, bytes: Uint8Array, entry: Omit<FixtureEntry, 'file'>) => void

export async function signedFixtures(mupdf: MupdfModule, simple: Uint8Array, write: Write): Promise<void> {
  provideMupdf(mupdf)
  const f = (await import('node-forge')).default
  const year = 365 * 864e5
  const now = Date.now()

  // A self-signed ID, as PaperTidy makes them.
  const selfKeys = await rsaKeyPair()
  const selfName = [
    { name: 'commonName', value: 'Grace Hopper' },
    { name: 'emailAddress', value: 'grace@example.com' }
  ]
  const selfCert = makeCertificate({
    subject: selfName,
    publicKey: selfKeys.publicKey,
    issuer: { attributes: selfName, key: selfKeys.privateKey },
    notBefore: new Date(now - year),
    notAfter: new Date(now + 5 * year)
  })
  const selfP12 = toP12(selfKeys.privateKey, [selfCert], SIGNED_PASSPHRASE, 'Grace Hopper')

  // A leaf issued by a test root CA (both in the signature).
  const rootKeys = await rsaKeyPair()
  const rootName = [
    { name: 'commonName', value: 'Folio Test Root CA' },
    { name: 'organizationName', value: 'Folio Tests' }
  ]
  const root = makeCertificate({
    subject: rootName,
    publicKey: rootKeys.publicKey,
    issuer: { attributes: rootName, key: rootKeys.privateKey },
    notBefore: new Date(now - year),
    notAfter: new Date(now + 10 * year),
    ca: true
  })
  const leafKeys = await rsaKeyPair()
  const leaf = makeCertificate({
    subject: [
      { name: 'commonName', value: 'Ada Lovelace' },
      { name: 'organizationName', value: 'Folio Tests' }
    ],
    publicKey: leafKeys.publicKey,
    issuer: { attributes: rootName, key: rootKeys.privateKey },
    notBefore: new Date(now - year),
    notAfter: new Date(now + 2 * year)
  })
  const chainP12 = toP12(leafKeys.privateKey, [leaf, root], SIGNED_PASSPHRASE, 'Ada Lovelace')

  const signed = await sign(mupdf, simple, selfP12, 'Grace Hopper')
  const facts = { signer: 'Grace Hopper', reason: 'I approve this document', box: BOX }
  write('signed', 'signed.pdf', signed, {
    description: 'simple.pdf signed by a self-signed RSA ID (Grace Hopper), visible box on page 1 (M9)',
    pageCount: 2,
    expect: { ...facts, signatures: 1 }
  })

  write('signedChained', 'signed-chained.pdf', await sign(mupdf, simple, chainP12, 'Ada Lovelace'), {
    description:
      'Signed by Ada Lovelace, whose certificate Folio Test Root CA issued; both are in the signature (M9)',
    pageCount: 2,
    expect: {
      signer: 'Ada Lovelace',
      issuer: 'Folio Test Root CA',
      rootCertificate: 'test-root-ca.cer',
      signatures: 1
    }
  })
  write('testRootCa', 'test-root-ca.cer', der(root, f), {
    description: 'The DER certificate of Folio Test Root CA, to trust in tests (M9)',
    pageCount: 0
  })

  // One byte of a signed page's size changed by hand (612 → 613 wide): the signature no longer verifies.
  const tampered = signed.slice()
  const box = Buffer.from(tampered).indexOf('/MediaBox', 0, 'latin1')
  const at = Buffer.from(tampered).indexOf('612', box, 'latin1')
  if (box < 0 || at < 0 || at - box > 40) throw new Error('fixture bug: no plain /MediaBox')
  tampered[at + 2] = '3'.charCodeAt(0)
  write('signedTampered', 'signed-tampered.pdf', tampered, {
    description:
      'signed.pdf with one byte inside the signed range changed by hand (a page 612 → 613 wide): integrity fails (M9)',
    pageCount: 2,
    expect: { ...facts, signatures: 1, tamperedAt: at + 2 }
  })

  // An incremental update after signing: a note (allowed for an approval signature).
  const annotated = withDoc(mupdf, signed, (doc) => {
    const a = doc.loadPage(1).createAnnotation('Text')
    a.setRect([400, 100, 420, 120])
    a.setContents('Added after signing')
    a.update()
    return doc.saveToBuffer('incremental').asUint8Array().slice()
  })
  write('signedAnnotated', 'signed-annotated.pdf', annotated, {
    description:
      'signed.pdf plus a note on page 2, saved incrementally: intact, annotations changed after signing (M9)',
    pageCount: 2,
    expect: { ...facts, signatures: 1, signedLength: signed.length, changes: ['annotations'] }
  })

  // An incremental update that replaces page 1's content: the signature verifies, but the page changed.
  const changed = withDoc(mupdf, signed, (doc) => {
    doc.findPage(0).put('Contents', doc.addStream('BT /F1 40 Tf 100 400 Td (FORGED) Tj ET', {}))
    return doc.saveToBuffer('incremental').asUint8Array().slice()
  })
  write('signedChanged', 'signed-changed.pdf', changed, {
    description:
      "signed.pdf with page 1's content replaced in a later incremental update: intact, but page content changed (M9)",
    pageCount: 2,
    expect: { ...facts, signatures: 1, signedLength: signed.length, changes: ['content'] }
  })

  // Two signatures, one per revision.
  const twice = await sign(mupdf, signed, chainP12, 'Ada Lovelace', {
    kind: 'new',
    page: 1,
    rect: [72, 600, 312, 672]
  })
  write('signedTwice', 'signed-twice.pdf', twice, {
    description:
      'signed.pdf signed again by Ada Lovelace on page 2: two signatures, the first covering its revision (M9)',
    pageCount: 2,
    expect: { signers: ['Grace Hopper', 'Ada Lovelace'], signatures: 2 }
  })
}
