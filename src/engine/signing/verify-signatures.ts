import type * as Mupdf from 'mupdf'
import * as asn1js from 'asn1js'
import * as pkijs from 'pkijs'
import {
  coveredBytes,
  isSaneByteRange,
  parsePdfDate,
  type CertificateSummary,
  type SignatureField,
  type SignedInfo
} from '../../shared/signing/digital-signatures'
import { mupdfModule } from '../annotations/annotations'
import { changesAfter } from './revisions'

/**
 * Signature fields and their verification (M9, D-007). Verification runs
 * in the view worker with pkijs over WebCrypto, on the bytes the document
 * was opened from (unsaved edits aren't signed). Trust roots come from
 * main (Node's copy of the Mozilla list): PaperTidy never goes online, so
 * there is no revocation check.
 */

const OID = {
  signedData: '1.2.840.113549.1.7.2',
  signingTime: '1.2.840.113549.1.9.5',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  email: '1.2.840.113549.1.9.1'
} as const

let engineReady = false
function ensureCryptoEngine(): void {
  if (engineReady) return
  // pkijs types `crypto` as the DOM's Crypto, which the Node lib doesn't declare; it's the same object.
  pkijs.setEngine(
    'papertidy',
    new pkijs.CryptoEngine({ name: 'papertidy', crypto: globalThis.crypto as never })
  )
  engineReady = true
}

/** A signature field, with its signature dictionary when it is signed. */
export interface FoundField {
  readonly field: Omit<SignatureField, 'signed'>
  readonly sig: Mupdf.PDFObject | null
}

const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)
const str = (o: Mupdf.PDFObject): string | null => (o.isString() ? o.asString() : null)

/** Every signature field in the document, in field order. */
export function signatureFields(doc: Mupdf.PDFDocument): FoundField[] {
  const root = doc.getTrailer().get('Root')
  const form = root.isDictionary() ? root.get('AcroForm') : root
  if (!form.isDictionary()) return []
  // Widget object number → page index.
  const pageOf = new Map<number, number>()
  const pages = doc.countPages()
  for (let i = 0; i < pages; i++) {
    const annots = doc.findPage(i).get('Annots')
    if (annots.isArray())
      annots.forEach((a) => {
        if (a.isIndirect()) pageOf.set(a.asIndirect(), i)
      })
  }
  const out: FoundField[] = []
  const seen = new Set<number>()
  const visit = (f: Mupdf.PDFObject, prefix: string, depth: number): void => {
    if (depth > 32 || !f.isDictionary()) return
    if (f.isIndirect()) {
      if (seen.has(f.asIndirect())) return
      seen.add(f.asIndirect())
    }
    const t = str(f.get('T'))
    const name = t === null ? prefix : prefix ? `${prefix}.${t}` : t
    const kids = f.get('Kids')
    // A field whose kids have no /T: its widgets.
    const kidFields: Mupdf.PDFObject[] = []
    const widgets: Mupdf.PDFObject[] = []
    if (nameOf(f.get('Subtype')) === 'Widget') widgets.push(f)
    if (kids.isArray())
      kids.forEach((k) => {
        if (k.isDictionary() && k.get('T').isNull()) widgets.push(k)
        else kidFields.push(k)
      })
    if (kidFields.length > 0) {
      for (const k of kidFields) visit(k, name, depth + 1)
      if (widgets.length === 0) return
    }
    if (nameOf(f.getInheritable('FT')) !== 'Sig') return
    const w = widgets[0]
    const id = w?.isIndirect() ? w.asIndirect() : null
    const page = id === null ? null : (pageOf.get(id) ?? null)
    let rect: [number, number, number, number] | null = null
    if (page !== null && id !== null) {
      const widget = doc
        .loadPage(page)
        .getWidgets()
        .find((x) => x.getObject().asIndirect() === id)
      const b = widget?.getBounds()
      if (b) rect = [b[0], b[1], b[2], b[3]]
    }
    const v = f.getInheritable('V')
    const sig = v.isDictionary() && !v.get('ByteRange').isNull() ? v : null
    out.push({ field: { name: name || '(unnamed)', page, rect, widget: id }, sig })
  }
  const fields = form.get('Fields')
  if (fields.isArray())
    fields.forEach((f) => {
      visit(f, '', 0)
    })
  return out
}

/** How many signed fields the document has. */
export function countSignedFields(doc: Mupdf.PDFDocument): number {
  return signatureFields(doc).filter((f) => f.sig !== null).length
}

function rdnValue(rdn: pkijs.RelativeDistinguishedNames, oid: string): string | null {
  for (const t of rdn.typesAndValues) {
    if (t.type !== oid) continue
    const v: unknown = (t.value as { valueBlock?: { value?: unknown } }).valueBlock?.value
    if (typeof v === 'string') return v
  }
  return null
}

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

async function selfSigned(c: pkijs.Certificate): Promise<boolean> {
  if (!c.issuer.isEqual(c.subject)) return false
  try {
    return await c.verify()
  } catch {
    return false
  }
}

async function summarize(c: pkijs.Certificate): Promise<CertificateSummary> {
  const der = new Uint8Array(c.toSchema().toBER())
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', der))
  const issuerCn = rdnValue(c.issuer, OID.commonName)
  return {
    commonName: rdnValue(c.subject, OID.commonName) ?? '(no name)',
    email: rdnValue(c.subject, OID.email),
    organization: rdnValue(c.subject, OID.organization),
    issuer: issuerCn ?? rdnValue(c.issuer, OID.organization) ?? '(unnamed issuer)',
    serial: hex(c.serialNumber.valueBlock.valueHexView),
    notBefore: c.notBefore.value.toISOString(),
    notAfter: c.notAfter.value.toISOString(),
    fingerprint: hex(digest),
    selfSigned: await selfSigned(c)
  }
}

/** Parses trust roots (DER) once per set. */
let rootsCache: { key: string; certs: pkijs.Certificate[] } | null = null
function parseRoots(roots: readonly Uint8Array[]): pkijs.Certificate[] {
  const key = `${roots.length}:${roots[0]?.length ?? 0}:${roots.at(-1)?.length ?? 0}`
  if (rootsCache?.key === key) return rootsCache.certs
  const certs: pkijs.Certificate[] = []
  for (const r of roots) {
    try {
      certs.push(pkijs.Certificate.fromBER(new Uint8Array(r)))
    } catch {
      // A root pkijs can't read can't anchor anything.
    }
  }
  rootsCache = { key, certs }
  return certs
}

type Base = Omit<
  SignedInfo,
  'integrity' | 'problem' | 'certificate' | 'chain' | 'trust' | 'certificateValidAtSigning'
>

function broken(base: Base, problem: string, integrity: 'broken' | 'unsupported' = 'broken'): SignedInfo {
  return {
    ...base,
    integrity,
    problem,
    certificate: null,
    chain: [],
    trust: 'untrusted',
    certificateValidAtSigning: null
  }
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** The hex string between `<` and `>` of the byte range's gap, decoded; null if it isn't one. */
function gapBytes(bytes: Uint8Array, from: number, to: number): Uint8Array | null {
  if (bytes[from] !== 0x3c || bytes[to - 1] !== 0x3e) return null
  const digits: number[] = []
  for (let i = from + 1; i < to - 1; i++) {
    const c = bytes[i] ?? 0
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) continue
    const v =
      c >= 0x30 && c <= 0x39
        ? c - 0x30
        : c >= 0x61 && c <= 0x66
          ? c - 0x57
          : c >= 0x41 && c <= 0x46
            ? c - 0x37
            : -1
    if (v < 0) return null
    digits.push(v)
  }
  if (digits.length % 2 === 1) digits.push(0)
  const out = new Uint8Array(digits.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = ((digits[2 * i] ?? 0) << 4) | (digits[2 * i + 1] ?? 0)
  return out
}

async function verifyOne(
  bytes: Uint8Array,
  sig: Mupdf.PDFObject,
  revision: number,
  roots: pkijs.Certificate[],
  now: Date
): Promise<{ info: SignedInfo; end: number | null }> {
  const pdfTime = parsePdfDate(str(sig.get('M')) ?? '')
  const base: Base = {
    signerName: str(sig.get('Name')) ?? '(unknown signer)',
    signingTime: pdfTime?.toISOString() ?? null,
    reason: str(sig.get('Reason')),
    location: str(sig.get('Location')),
    contactInfo: str(sig.get('ContactInfo')),
    subFilter: nameOf(sig.get('SubFilter')) ?? '',
    revision,
    coversWholeFile: false,
    changes: []
  }
  const br = sig.get('ByteRange')
  const range: number[] = []
  if (br.isArray())
    br.forEach((x) => {
      range.push(x.isNumber() ? x.asNumber() : -1)
    })
  if (!isSaneByteRange(range, bytes.length))
    return { info: broken(base, 'Its byte range doesn’t fit the file.'), end: null }
  const [, b, c, d] = range
  const end = c + d
  const withRange: Base = { ...base, coversWholeFile: end === bytes.length }
  const contents = sig.get('Contents')
  const cms = contents.isString() ? contents.asByteString() : null
  const gap = gapBytes(bytes, b, c)
  // The covered range must leave out exactly the /Contents string, and nothing else.
  if (!cms || !gap || !equalBytes(gap, cms))
    return { info: broken(withRange, 'Its byte range doesn’t frame the signature value.'), end }
  if (!['adbe.pkcs7.detached', 'ETSI.CAdES.detached', 'adbe.pkcs7.sha1'].includes(base.subFilter))
    return {
      info: broken(
        withRange,
        `Its format (${base.subFilter || 'none'}) isn’t one PaperTidy checks.`,
        'unsupported'
      ),
      end
    }

  const asn = asn1js.fromBER(cms)
  if (asn.offset === -1) return { info: broken(withRange, 'The signature value is damaged.'), end }
  let sd: pkijs.SignedData
  try {
    const ci = new pkijs.ContentInfo({ schema: asn.result })
    if (ci.contentType !== OID.signedData)
      return { info: broken(withRange, 'The signature value is not CMS signed data.'), end }
    sd = new pkijs.SignedData({ schema: ci.content })
  } catch {
    return { info: broken(withRange, 'The signature value is damaged.'), end }
  }
  const data = coveredBytes(bytes, [0, b, c, d])

  // Signing time: the signed attribute, else /M.
  const attr = sd.signerInfos[0]?.signedAttrs?.attributes.find((a) => a.type === OID.signingTime)
  const t: unknown = attr?.values[0]
  const cmsTime = t instanceof asn1js.UTCTime || t instanceof asn1js.GeneralizedTime ? t.toDate() : null
  const signingTime = cmsTime ?? pdfTime
  const timed: Base = { ...withRange, signingTime: signingTime?.toISOString() ?? null }

  let intact = false
  let problem: string | null = null
  let signer: pkijs.Certificate | null = null
  try {
    if (base.subFilter === 'adbe.pkcs7.sha1') {
      const r = await sd.verify({ signer: 0, extendedMode: true, checkChain: false })
      const e = sd.encapContentInfo.eContent?.valueBlock.valueHexView
      const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', data))
      intact = r.signatureVerified === true && e !== undefined && equalBytes(new Uint8Array(e), h)
      signer = r.signerCertificate ?? null
    } else {
      const r = await sd.verify({ signer: 0, data: data.buffer, extendedMode: true, checkChain: false })
      intact = r.signatureVerified === true
      signer = r.signerCertificate ?? null
    }
  } catch (err) {
    const e = err as { message?: unknown; signerCertificate?: unknown }
    if (e.signerCertificate instanceof pkijs.Certificate) signer = e.signerCertificate
    problem = typeof e.message === 'string' && e.message ? e.message : null
  }
  const certs = (sd.certificates ?? []).filter((x): x is pkijs.Certificate => x instanceof pkijs.Certificate)
  signer ??= certs[0] ?? null
  const certificate = signer ? await summarize(signer) : null
  const chain = await Promise.all(certs.filter((x) => x !== signer).map(summarize))
  const info: Omit<SignedInfo, 'integrity' | 'problem' | 'trust'> = {
    ...timed,
    signerName: certificate?.commonName ?? base.signerName,
    certificate,
    chain,
    certificateValidAtSigning:
      certificate && signingTime
        ? Date.parse(certificate.notBefore) <= signingTime.getTime() &&
          signingTime.getTime() <= Date.parse(certificate.notAfter)
        : null
  }
  let trust: SignedInfo['trust'] = 'untrusted'
  if (signer) {
    try {
      const v = await new pkijs.CertificateChainValidationEngine({
        trustedCerts: roots,
        certs: [signer, ...certs.filter((x) => x !== signer)],
        checkDate: signingTime ?? now
      }).verify()
      if (v.result) trust = 'trusted'
    } catch {
      // Not trusted.
    }
    if (trust !== 'trusted' && certificate?.selfSigned) trust = 'selfSigned'
  }
  if (!intact)
    return {
      info: {
        ...info,
        trust,
        integrity: 'broken',
        problem: problem ?? 'The document’s bytes no longer match the signature.'
      },
      end
    }
  return { info: { ...info, trust, integrity: 'intact', problem: null }, end }
}

/**
 * Verifies every signature in `bytes`. Fields come from the same bytes;
 * revisions are numbered by where each signed range ends.
 */
export async function verifySignatures(
  bytes: Uint8Array,
  roots: readonly Uint8Array[],
  now = new Date()
): Promise<SignatureField[]> {
  ensureCryptoEngine()
  const M = mupdfModule()
  const cur = M.Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!cur) return []
  try {
    const found = signatureFields(cur)
    const ends = found
      .map((f) => {
        const br = f.sig?.get('ByteRange')
        return br?.isArray() && br.length === 4 ? br.get(2).asNumber() + br.get(3).asNumber() : Infinity
      })
      .map((e, i) => ({ e, i }))
      .sort((a, b) => a.e - b.e)
    const revisionOf = new Map(ends.map((x, k) => [x.i, k + 1]))
    const trusted = parseRoots(roots)
    const out: SignatureField[] = []
    const olds = new Map<number, Mupdf.PDFDocument>()
    try {
      for (let i = 0; i < found.length; i++) {
        const f = found[i]
        if (!f) continue
        if (!f.sig) {
          out.push({ ...f.field, signed: null })
          continue
        }
        const { info, end } = await verifyOne(bytes, f.sig, revisionOf.get(i) ?? i + 1, trusted, now)
        let changes = info.changes
        if (end !== null && end < bytes.length && info.integrity !== 'unsupported') {
          let old = olds.get(end)
          if (!old) {
            const o = M.Document.openDocument(bytes.slice(0, end), 'application/pdf').asPDF()
            if (o) {
              old = o
              olds.set(end, o)
            }
          }
          try {
            changes = old ? changesAfter(bytes, end, cur, old) : ['other']
          } catch {
            changes = ['other']
          }
        }
        out.push({ ...f.field, signed: { ...info, changes } })
      }
    } finally {
      for (const o of olds.values()) o.destroy()
    }
    return out
  } finally {
    cur.destroy()
  }
}
