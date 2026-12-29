import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { rootCertificates } from 'node:tls'
import { join } from 'node:path'
import * as asn1js from 'asn1js'
import type * as Mupdf from 'mupdf'
import * as pkijs from 'pkijs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createSelfSignedIdentity,
  makeCertificate,
  readIdentity,
  rsaKeyPair,
  signPrepared,
  toP12
} from '../../src/main/services/signing'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { checkTarget, prepareSignature } from '../../src/engine/signing/sign-fields'
import {
  embedSignature,
  findPlaceholder,
  latin1,
  type SignatureDetails
} from '../../src/shared/signing/digital-signatures'
import type { EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { countInRect, openPdf, renderRgb, saveForInterop } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
  // pkijs types `crypto` as the DOM's Crypto, which the Node lib doesn't declare; Node's webcrypto is that object.
  pkijs.setEngine('node', new pkijs.CryptoEngine({ name: 'node', crypto: webcrypto as never }))
})

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

const IDS = join(__dirname, '../fixtures/identities')
const PASS = 'folio-test'

const details = (over: Partial<SignatureDetails> = {}): SignatureDetails => ({
  name: 'Grace Hopper',
  reason: 'I approve this document',
  location: 'Arlington',
  contactInfo: null,
  signingTime: '2026-10-23T10:00:00Z',
  dateText: '23 Oct 2026, 10:00',
  image: null,
  ...over
})

/** Prepares on a document opened just for it, as the engine will. */
function prepare(
  bytes: Uint8Array,
  target: Parameters<typeof prepareSignature>[1],
  d = details()
): Uint8Array {
  const doc = openPdf(mupdf, bytes)
  try {
    expect(checkTarget(doc, target)).toBeNull()
    return prepareSignature(doc, target, d)
  } finally {
    doc.destroy()
  }
}

interface Verified {
  intact: boolean
  signer: string
  certificates: number
  coversWholeFile: boolean
  chainTrusted: boolean | null
}

/** Every signature in the file, verified with pkijs (the slice 3 verifier, inline). */
async function verifyAll(bytes: Uint8Array, trusted: pkijs.Certificate[] | null = null): Promise<Verified[]> {
  const text = latin1(bytes)
  const out: Verified[] = []
  for (const m of text.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)) {
    const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number]
    const hex = text.slice(a + b + 1, c - 1)
    const data = Buffer.concat([bytes.subarray(a, a + b), bytes.subarray(c, c + d)])
    // After a full rewrite the range no longer frames /Contents: the signature is broken.
    if (text[a + b] !== '<' || text[c - 1] !== '>' || !/^[0-9a-fA-F]*$/.test(hex) || c + d > bytes.length) {
      out.push({ intact: false, signer: '', certificates: 0, coversWholeFile: false, chainTrusted: null })
      continue
    }
    // With its zero padding, which the parser ignores: a signature can itself end in a zero byte.
    const der = Buffer.from(hex, 'hex')
    const sd = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(new Uint8Array(der)).content })
    let intact: boolean
    try {
      const r = await sd.verify({ signer: 0, data: new Uint8Array(data).buffer, extendedMode: true })
      intact = r.signatureVerified === true
    } catch {
      intact = false
    }
    let chainTrusted: boolean | null = null
    if (trusted) {
      const engine = new pkijs.CertificateChainValidationEngine({
        trustedCerts: trusted,
        certs: (sd.certificates ?? []).filter((x): x is pkijs.Certificate => x instanceof pkijs.Certificate)
      })
      chainTrusted = (await engine.verify()).result
    }
    const signer = (sd.certificates?.[0] as pkijs.Certificate).subject.typesAndValues
      .map((t) => t.value.valueBlock.value)
      .join(', ')
    out.push({
      intact,
      signer,
      certificates: sd.certificates?.length ?? 0,
      coversWholeFile: c + d === bytes.length,
      chainTrusted
    })
  }
  return out
}

let selfSigned: { p12: Uint8Array; name: string } | null = null
async function identity(): Promise<{ p12: Uint8Array; name: string }> {
  if (!selfSigned) {
    const id = await createSelfSignedIdentity({
      name: 'Grace Hopper',
      email: 'grace@example.com',
      years: 5,
      passphrase: PASS
    })
    selfSigned = { p12: id.p12, name: id.certificate.commonName }
  }
  return selfSigned
}

async function signNew(bytes: Uint8Array, page = 0): Promise<Uint8Array> {
  const id = await identity()
  const prepared = prepare(bytes, { kind: 'new', page, rect: [72, 600, 312, 672] })
  return signPrepared(prepared, id.p12, PASS, new Date('2026-10-23T10:00:00Z'))
}

/** A sticky note on page 0 at y, as the renderer adds one. */
const note = (y: number, contents: string): Parameters<Engine['apply']>[1] => ({
  kind: 'addAnnotations',
  items: [
    {
      page: 0,
      spec: {
        type: 'Text',
        at: [400, y],
        icon: 'Note',
        author: 'Tester',
        color: [1, 0.8, 0],
        opacity: 1,
        contents
      }
    }
  ]
})

const dark = (r: number, g: number, b: number): boolean => r < 110 && g < 110 && b < 110

describe('M9 spikes', () => {
  it('S41 MuPDF writes the placeholder, PaperTidy splices it, P12Signer signs, pkijs verifies; a changed byte fails', async () => {
    const src = fixture('simple').bytes()
    const prepared = prepare(src, { kind: 'new', page: 0, rect: [72, 600, 312, 672] })
    // An incremental update: the original bytes are a prefix.
    expect(Buffer.from(prepared.subarray(0, src.length)).equals(Buffer.from(src))).toBe(true)
    const place = findPlaceholder(prepared)
    expect(place).not.toBeNull()
    const t0 = performance.now()
    const id = await identity()
    const signed = await signPrepared(prepared, id.p12, PASS, new Date('2026-10-23T10:00:00Z'))
    log('S41 sign ms', Math.round(performance.now() - t0), 'file', signed.length)
    expect(signed.length).toBe(prepared.length)
    const [v] = await verifyAll(signed)
    expect(v).toMatchObject({
      intact: true,
      signer: 'Grace Hopper, grace@example.com',
      certificates: 1,
      coversWholeFile: true
    })
    // MuPDF reads it without repairing, and sees one more version.
    const re = openPdf(mupdf, signed)
    expect(re.wasRepaired()).toBe(false)
    expect(re.countVersions()).toBe(openPdf(mupdf, src).countVersions() + 1)
    const sig = re.getTrailer().get('Root', 'AcroForm', 'Fields').get(0).get('V')
    expect(sig.get('SubFilter').asName()).toBe('adbe.pkcs7.detached')
    expect(sig.get('Reason').asString()).toBe('I approve this document')
    expect(re.getTrailer().get('Root', 'AcroForm', 'SigFlags').asNumber()).toBe(3)
    // A changed byte anywhere in the covered range breaks it.
    for (const at of [20, Math.floor(signed.length / 2), signed.length - 5]) {
      if (place && at >= place.contentsAt && at < place.contentsEnd) continue
      const bad = signed.slice()
      bad[at] = (bad[at] ?? 0) ^ 1
      expect((await verifyAll(bad))[0]?.intact, `byte ${at}`).toBe(false)
    }
    saveForInterop('m9-spike-signed.pdf', signed)
  })

  it('S41b the source can use an xref stream and object streams; the update is still signable', async () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    let src: Uint8Array
    try {
      src = doc.saveToBuffer('garbage,compress,objstms').asUint8Array().slice()
    } finally {
      doc.destroy()
    }
    const usesXrefStream = /\/Type\s*\/XRef/.test(latin1(src))
    log('S41b source has an xref stream', usesXrefStream)
    const signed = await signNew(src)
    expect((await verifyAll(signed))[0]?.intact).toBe(true)
    expect(openPdf(mupdf, signed).wasRepaired()).toBe(false)
    // The signature dictionary is plain text, never inside an object stream.
    expect(findPlaceholder(signed)).toBeNull()
    expect(latin1(signed)).toMatch(/\/ByteRange\[0 \d+ \d+ \d+\s*\]/)
  })

  it('S42 the visible box: text, or an M7 signature with the details; an existing empty field signs too', async () => {
    const signed = await signNew(fixture('simple').bytes())
    const page = openPdf(mupdf, signed).loadPage(0)
    const w = page.getWidgets()[0]
    expect(w?.getFieldType()).toBe('signature')
    const box = w?.getBounds() ?? [0, 0, 0, 0]
    log('S42 widget bounds', box)
    // Page space: y down. The box was drawn at 72..312 × 600..672.
    expect(box.map(Math.round)).toEqual([72, 600, 312, 672])
    const img = renderRgb(mupdf, page)
    const left = countInRect(img, [74, 602, 190, 670], dark).hits
    const right = countInRect(img, [194, 602, 310, 670], dark).hits
    log('S42 text pixels left/right', left, right)
    expect(left).toBeGreaterThan(150)
    expect(right).toBeGreaterThan(150)

    // An existing empty field (forms fixture), with an M7 signature drawn in blue.
    const forms = fixture('forms').bytes()
    const fdoc = openPdf(mupdf, forms)
    let target: { kind: 'field'; page: number; widget: number } | null = null
    for (let p = 0; p < fdoc.countPages() && !target; p++)
      for (const x of fdoc.loadPage(p).getWidgets())
        if (x.getFieldType() === 'signature')
          target = { kind: 'field', page: p, widget: x.getObject().asIndirect() }
    expect(target).not.toBeNull()
    if (!target) return
    // A text field is refused.
    const text = fdoc
      .loadPage(target.page)
      .getWidgets()
      .find((x) => x.getFieldType() === 'text')
    expect(
      checkTarget(fdoc, { kind: 'field', page: target.page, widget: text?.getObject().asIndirect() ?? 0 })
    ).toBe('NOT_A_SIGNATURE_FIELD')
    const strokes = {
      type: 'strokes' as const,
      width: 200,
      height: 60,
      strokes: [
        [
          [10, 30],
          [50, 5],
          [90, 50],
          [130, 10],
          [190, 40]
        ] as const
      ],
      color: [0, 0, 0.8] as const,
      lineWidth: 3
    }
    const id = await identity()
    const prepared = prepare(forms, target, details({ image: strokes }))
    const signed2 = await signPrepared(prepared, id.p12, PASS, new Date())
    expect((await verifyAll(signed2))[0]?.intact).toBe(true)
    const re = openPdf(mupdf, signed2)
    const w2 = re
      .loadPage(target.page)
      .getWidgets()
      .find((x) => x.getObject().asIndirect() === target.widget)
    expect(w2?.getObject().get('V').get('Type').asName()).toBe('Sig')
    // Signing it again is refused.
    expect(checkTarget(re, target)).toBe('ALREADY_SIGNED')
    const b = w2?.getBounds() ?? [0, 0, 0, 0]
    const blue = (r: number, g: number, bl: number): boolean => bl > 150 && r < 100 && g < 100
    expect(countInRect(renderRgb(mupdf, re.loadPage(target.page)), b, blue).hits).toBeGreaterThan(50)
    saveForInterop('m9-signed-field.pdf', signed2)

    // A page with /Rotate 90: the box keeps its place and the text is drawn (upright on screen).
    const rot = fixture('rotatedCropped').bytes()
    const rdoc = openPdf(mupdf, rot)
    const rp = Array.from({ length: rdoc.countPages() }, (_, i) => i).find(
      (i) => rdoc.findPage(i).get('Rotate').isNumber() && rdoc.findPage(i).get('Rotate').asNumber() === 90
    )
    expect(rp).toBeDefined()
    const id0 = await identity()
    const rotated = await signPrepared(
      prepare(rot, { kind: 'new', page: rp ?? 0, rect: [72, 300, 312, 372] }),
      id0.p12,
      PASS,
      new Date()
    )
    const rpage = openPdf(mupdf, rotated).loadPage(rp ?? 0)
    const rb = rpage.getWidgets()[0]?.getBounds() ?? [0, 0, 0, 0]
    expect(rb.map(Math.round)).toEqual([72, 300, 312, 372])
    expect(countInRect(renderRgb(mupdf, rpage), rb, dark).hits).toBeGreaterThan(200)
    saveForInterop('m9-signed-rotated.pdf', rotated)
  })

  it('S43 a signed document: edit, save incrementally, reopen, edit, save again; every signature stays intact', async () => {
    const signed = await signNew(fixture('simple').bytes())
    const e = new Engine(mupdf)
    expectOk(e.open('d', signed))
    expectOk(e.apply('d', note(100, 'after signing')))
    const first = expectOk(e.save('d', 'incremental'))
    expect(first.mode).toBe('incremental')
    expect(Buffer.from(first.bytes.subarray(0, signed.length)).equals(Buffer.from(signed))).toBe(true)
    expect((await verifyAll(first.bytes))[0]).toMatchObject({ intact: true, coversWholeFile: false })
    // The second incremental save in one session is the D-003 quirk; the engine falls back to a full save.
    expectOk(e.apply('d', note(140, 'again')))
    const second = expectOk(e.save('d', 'incremental'))
    expect(second.mode).toBe('full')
    // A full save rewrites the file: the signed bytes are gone, so the signature breaks.
    expect((await verifyAll(second.bytes))[0]?.intact).toBe(false)
    // So a signed document reopens from what was written before the next edit.
    const e2 = new Engine(mupdf)
    expectOk(e2.open('d', first.bytes))
    expectOk(e2.apply('d', note(140, 'again')))
    const third = expectOk(e2.save('d', 'incremental'))
    expect(third.mode).toBe('incremental')
    expect(Buffer.from(third.bytes.subarray(0, first.bytes.length)).equals(Buffer.from(first.bytes))).toBe(
      true
    )
    expect((await verifyAll(third.bytes))[0]?.intact).toBe(true)
    const re = openPdf(mupdf, third.bytes)
    expect(re.wasRepaired()).toBe(false)
    expect(re.loadPage(0).getAnnotations().length).toBe(2)
    log('S43 versions', re.countVersions(), 'bytes', signed.length, first.bytes.length, third.bytes.length)

    // A second signature on the signed file: both stay intact; the first covers only its revision.
    const id = await identity()
    const twice = await signPrepared(
      prepare(third.bytes, { kind: 'new', page: 1, rect: [72, 72, 312, 144] }),
      id.p12,
      PASS,
      new Date()
    )
    const both = await verifyAll(twice)
    expect(both.map((v) => [v.intact, v.coversWholeFile])).toEqual([
      [true, false],
      [true, true]
    ])
    saveForInterop('m9-signed-twice.pdf', twice)
  })

  it('S44 what changed after signing: the objects an update rewrote, compared with the signed revision', async () => {
    const signed = await signNew(fixture('simple').bytes())
    const signedEnd = signed.length

    /** Object numbers a later update wrote (as text, or inside an object stream), whose content differs. */
    const changedObjects = (bytes: Uint8Array): number[] => {
      const tail = latin1(bytes.subarray(signedEnd))
      const nums = new Set<number>()
      for (const m of tail.matchAll(/(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g)) nums.add(Number(m[1]))
      const cur = openPdf(mupdf, bytes)
      const old = openPdf(mupdf, bytes.subarray(0, signedEnd))
      for (const n of [...nums]) {
        const o = cur.newIndirect(n).resolve()
        if (o.isStream() && o.get('Type').isName() && o.get('Type').asName() === 'ObjStm') {
          const head = new TextDecoder()
            .decode(o.readStream().asUint8Array())
            .slice(0, o.get('First').asNumber())
          const pairs = head.trim().split(/\s+/).map(Number)
          for (let i = 0; i < pairs.length; i += 2) nums.add(pairs[i] ?? 0)
          nums.delete(n)
        }
      }
      const same = (n: number): boolean => {
        if (n >= old.countObjects()) return false
        const a = cur.newIndirect(n).resolve()
        const b = old.newIndirect(n).resolve()
        if (a.toString() !== b.toString()) return false
        if (a.isStream() !== b.isStream()) return false
        return (
          !a.isStream() ||
          Buffer.from(a.readRawStream().asUint8Array()).equals(Buffer.from(b.readRawStream().asUint8Array()))
        )
      }
      return [...nums].filter((n) => n < old.countObjects() && !same(n)).sort((x, y) => x - y)
    }
    const pageNum = openPdf(mupdf, signed).findPage(0).asIndirect()

    // Unchanged: an incremental save with no edits rewrites nothing that differs.
    const e0 = new Engine(mupdf)
    expectOk(e0.open('d', signed))
    expect(changedObjects(expectOk(e0.save('d', 'incremental')).bytes)).toEqual([])

    // An annotation: only the page's /Annots changes (the annotation itself is new).
    const e1 = new Engine(mupdf)
    expectOk(e1.open('d', signed))
    expectOk(e1.apply('d', note(100, 'x')))
    const annotated = expectOk(e1.save('d', 'incremental')).bytes
    const c1 = changedObjects(annotated)
    expect(c1).toEqual([pageNum])
    const before = openPdf(mupdf, signed).findPage(0)
    const after = openPdf(mupdf, annotated).findPage(0)
    const keysDiffering = (a: Mupdf.PDFObject, b: Mupdf.PDFObject): string[] => {
      const keys = new Set<string>()
      a.forEach((_, k) => keys.add(String(k)))
      b.forEach((_, k) => keys.add(String(k)))
      return [...keys].filter((k) => a.get(k).toString() !== b.get(k).toString())
    }
    expect(keysDiffering(before, after)).toEqual(['Annots'])
    saveForInterop('m9-signed-then-annotated.pdf', annotated)

    // Page content: the page's /Contents changes, which no approval signature allows.
    const forged = openPdf(mupdf, signed)
    forged.findPage(0).put('Contents', forged.addStream('BT /F1 40 Tf 100 400 Td (FORGED) Tj ET', {}))
    const forgedBytes = forged.saveToBuffer('incremental').asUint8Array().slice()
    expect(changedObjects(forgedBytes)).toEqual([pageNum])
    expect(keysDiffering(before, openPdf(mupdf, forgedBytes).findPage(0))).toEqual(['Contents'])
    // The signature itself still verifies: its bytes are intact. Only the comparison tells.
    expect((await verifyAll(forgedBytes))[0]?.intact).toBe(true)
    saveForInterop('m9-signed-then-changed.pdf', forgedBytes)

    // A changed content stream, in place (same object number).
    const inPlace = openPdf(mupdf, signed)
    const contents = inPlace.findPage(0).get('Contents')
    const stream = contents.isArray() ? contents.get(0) : contents
    stream.writeStream(new TextEncoder().encode('BT /F1 40 Tf 100 400 Td (FORGED) Tj ET'))
    const inPlaceBytes = inPlace.saveToBuffer('incremental').asUint8Array().slice()
    expect(changedObjects(inPlaceBytes)).toEqual([stream.asIndirect()])

    // An update with an object stream (as other apps write them) is read too.
    const objstm = openPdf(mupdf, signed)
    objstm.findPage(0).put('Contents', objstm.addStream('BT /F1 40 Tf 100 400 Td (FORGED) Tj ET', {}))
    let objstmBytes: Uint8Array | null = null
    try {
      objstmBytes = objstm.saveToBuffer('incremental,objstms').asUint8Array().slice()
    } catch (err) {
      log('S44 incremental with object streams not supported:', String(err))
    }
    if (objstmBytes) {
      const tail = latin1(objstmBytes.subarray(signedEnd))
      log(
        'S44 objstm update has ObjStm',
        /\/Type\s*\/ObjStm/.test(tail),
        'XRef',
        /\/Type\s*\/XRef/.test(tail)
      )
      expect(changedObjects(objstmBytes)).toEqual([pageNum])
    }
  })

  it('S45 Digital ID files: PaperTidy-made, OpenSSL modern and legacy sign; EC, certificate-only, wrong passphrase and junk are refused', async () => {
    const own = await identity()
    expect(readIdentity(own.p12, PASS)).toMatchObject({
      ok: true,
      certificate: { commonName: 'Grace Hopper', selfSigned: true }
    })
    const file = (n: string): Uint8Array => new Uint8Array(readFileSync(join(IDS, n)))
    for (const n of ['openssl-modern.p12', 'openssl-legacy.p12']) {
      const r = readIdentity(file(n), PASS)
      expect(r, n).toMatchObject({
        ok: true,
        certificate: { commonName: 'OpenSSL Modern Test', organization: 'Folio Tests' }
      })
      const signed = await signPrepared(
        prepare(fixture('simple').bytes(), { kind: 'new', page: 0, rect: [72, 600, 312, 672] }),
        file(n),
        PASS,
        new Date()
      )
      expect((await verifyAll(signed))[0]?.intact, n).toBe(true)
    }
    expect(readIdentity(file('openssl-ec.p12'), PASS)).toEqual({ ok: false, problem: 'UNSUPPORTED_KEY' })
    expect(readIdentity(file('openssl-cert-only.p12'), PASS)).toEqual({
      ok: false,
      problem: 'NO_PRIVATE_KEY'
    })
    expect(readIdentity(file('openssl-modern.p12'), 'wrong')).toEqual({
      ok: false,
      problem: 'WRONG_PASSPHRASE'
    })
    expect(readIdentity(own.p12, 'wrong')).toEqual({ ok: false, problem: 'WRONG_PASSPHRASE' })
    expect(readIdentity(new TextEncoder().encode('not a p12'), PASS)).toEqual({
      ok: false,
      problem: 'NOT_PKCS12'
    })
    expect(readIdentity(fixture('simple').bytes(), PASS)).toEqual({ ok: false, problem: 'NOT_PKCS12' })
  })

  it('S46 trust: a chain to a CA PaperTidy is given verifies; self-signed and unknown CAs do not; Node has the Mozilla roots', async () => {
    const rootKeys = await rsaKeyPair()
    const rootName = [{ name: 'commonName', value: 'Folio Test Root CA' }]
    const now = Date.now()
    const root = makeCertificate({
      subject: rootName,
      publicKey: rootKeys.publicKey,
      issuer: { attributes: rootName, key: rootKeys.privateKey },
      notBefore: new Date(now - 864e5),
      notAfter: new Date(now + 3650 * 864e5),
      ca: true
    })
    const leafKeys = await rsaKeyPair()
    const leaf = makeCertificate({
      subject: [{ name: 'commonName', value: 'Ada Lovelace' }],
      publicKey: leafKeys.publicKey,
      issuer: { attributes: rootName, key: rootKeys.privateKey },
      notBefore: new Date(now - 864e5),
      notAfter: new Date(now + 365 * 864e5)
    })
    const p12 = toP12(leafKeys.privateKey, [leaf, root], PASS, 'Ada Lovelace')
    expect(readIdentity(p12, PASS)).toMatchObject({
      ok: true,
      certificate: { commonName: 'Ada Lovelace', issuer: 'Folio Test Root CA', selfSigned: false },
      chain: [{ commonName: 'Folio Test Root CA', selfSigned: true }]
    })
    const signed = await signPrepared(
      prepare(fixture('simple').bytes(), { kind: 'new', page: 0, rect: [72, 600, 312, 672] }),
      p12,
      PASS,
      new Date()
    )
    const forge = await import('node-forge')
    const toPkijs = (c: typeof root): pkijs.Certificate =>
      pkijs.Certificate.fromBER(
        new Uint8Array(
          Buffer.from(forge.default.asn1.toDer(forge.default.pki.certificateToAsn1(c)).getBytes(), 'binary')
        )
      )
    const [chained] = await verifyAll(signed, [toPkijs(root)])
    expect(chained).toMatchObject({ intact: true, certificates: 2, chainTrusted: true })

    // The Mozilla roots Node bundles: offline, and they don't include PaperTidy's test CA.
    const mozilla = rootCertificates.map((pem) =>
      pkijs.Certificate.fromBER(new Uint8Array(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64')))
    )
    log('S46 Node root certificates', mozilla.length)
    expect(mozilla.length).toBeGreaterThan(100)
    expect((await verifyAll(signed, mozilla))[0]?.chainTrusted).toBe(false)
    const self = await signNew(fixture('simple').bytes())
    expect((await verifyAll(self, mozilla))[0]).toMatchObject({ intact: true, chainTrusted: false })
    // asn1js is what pkijs parses with; a broken /Contents is refused, not a crash.
    expect(asn1js.fromBER(new Uint8Array([0x30, 0x80, 0x01])).offset).toBe(-1)
  })

  it('a signature that would not fit its placeholder is refused, not written past it', () => {
    const place = { byteRangeAt: 0, byteRangeLength: 47, contentsAt: 100, contentsEnd: 110 }
    expect(() => embedSignature(new Uint8Array(200), place, new Uint8Array(5))).toThrow(/needs 5 bytes; 4/)
  })
})
