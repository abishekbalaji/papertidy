import { createHash, generateKeyPair as nodeGenerateKeyPair } from 'node:crypto'
import { promisify } from 'node:util'
import { P12Signer } from '@signpdf/signer-p12'
import forge from 'node-forge'
import {
  embedSignature,
  fillByteRange,
  findPlaceholder,
  type CertificateSummary,
  type IdentityProblem
} from '../../shared/signing/digital-signatures'

/**
 * Digital IDs and signing (M9, D-007). Main process only, and no Electron
 * imports, so tests and the fixture generator use it in plain Node. Private
 * keys and passphrases never leave this process.
 */

const generateKeyPair = promisify(nodeGenerateKeyPair)

/** PKCS#12 bag types (RFC 7292). */
const OID = {
  keyBag: '1.2.840.113549.1.12.10.1.1',
  shroudedKeyBag: '1.2.840.113549.1.12.10.1.2',
  certBag: '1.2.840.113549.1.12.10.1.3'
} as const

export interface NewIdentity {
  readonly name: string
  readonly email?: string
  readonly organization?: string
  /** How long the certificate is valid, in years from now. */
  readonly years: number
  readonly passphrase: string
}

/** One certificate's attributes, as forge reads and writes them. */
type Attributes = { name: string; value: string }[]

function attributes(id: { name: string; email?: string; organization?: string }): Attributes {
  const a: Attributes = [{ name: 'commonName', value: id.name }]
  if (id.organization) a.push({ name: 'organizationName', value: id.organization })
  if (id.email) a.push({ name: 'emailAddress', value: id.email })
  return a
}

/** An RSA-2048 key pair, made by Node's crypto off the main thread. */
export async function rsaKeyPair(): Promise<{
  privateKey: forge.pki.rsa.PrivateKey
  publicKey: forge.pki.rsa.PublicKey
}> {
  const { privateKey, publicKey } = await generateKeyPair('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
  return {
    privateKey: forge.pki.privateKeyFromPem(privateKey),
    publicKey: forge.pki.publicKeyFromPem(publicKey)
  }
}

/**
 * A certificate for `publicKey`, signed by `issuer` (self-signed when it's
 * the subject's own key). `ca` makes it a certificate authority.
 */
export function makeCertificate(opts: {
  subject: Attributes
  publicKey: forge.pki.rsa.PublicKey
  issuer: { attributes: Attributes; key: forge.pki.rsa.PrivateKey }
  notBefore: Date
  notAfter: Date
  ca?: boolean
}): forge.pki.Certificate {
  const cert = forge.pki.createCertificate()
  cert.publicKey = opts.publicKey
  // Positive, 16 bytes: the first byte below 0x80.
  cert.serialNumber = `${(Math.floor(Math.random() * 0x70) + 0x10).toString(16)}${forge.util.bytesToHex(forge.random.getBytesSync(15))}`
  cert.validity.notBefore = opts.notBefore
  cert.validity.notAfter = opts.notAfter
  cert.setSubject(opts.subject)
  cert.setIssuer(opts.issuer.attributes)
  cert.setExtensions(
    opts.ca
      ? [
          { name: 'basicConstraints', cA: true, critical: true },
          { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
          { name: 'subjectKeyIdentifier' }
        ]
      : [
          { name: 'basicConstraints', cA: false },
          { name: 'keyUsage', digitalSignature: true, nonRepudiation: true, critical: true },
          // Document signing (Adobe's OID), as Acrobat makes for its own self-signed IDs.
          { name: 'extKeyUsage', '1.2.840.113583.1.1.5': true, emailProtection: true },
          { name: 'subjectKeyIdentifier' }
        ]
  )
  cert.sign(opts.issuer.key, forge.md.sha256.create())
  return cert
}

/** A PKCS#12 file with the key and its certificate chain (signer first). AES-256, SHA-256 MAC. */
export function toP12(
  key: forge.pki.rsa.PrivateKey,
  chain: forge.pki.Certificate[],
  passphrase: string,
  friendlyName: string
): Uint8Array {
  const asn1 = forge.pkcs12.toPkcs12Asn1(key, chain, passphrase, {
    algorithm: 'aes256',
    friendlyName,
    generateLocalKeyId: true
  })
  return new Uint8Array(Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary'))
}

/** A new self-signed Digital ID, as a PKCS#12 file. */
export async function createSelfSignedIdentity(
  id: NewIdentity,
  now = new Date()
): Promise<{ p12: Uint8Array; certificate: CertificateSummary; certificateDer: Uint8Array }> {
  const keys = await rsaKeyPair()
  const subject = attributes(id)
  const notAfter = new Date(now)
  notAfter.setFullYear(notAfter.getFullYear() + id.years)
  const cert = makeCertificate({
    subject,
    publicKey: keys.publicKey,
    issuer: { attributes: subject, key: keys.privateKey },
    notBefore: new Date(now.getTime() - 60_000),
    notAfter
  })
  return {
    p12: toP12(keys.privateKey, [cert], id.passphrase, id.name),
    certificate: summarize(cert),
    certificateDer: certificateDer(cert)
  }
}

export type IdentityRead =
  | { ok: true; certificate: CertificateSummary; certificateDer: Uint8Array; chain: CertificateSummary[] }
  | { ok: false; problem: IdentityProblem }

/**
 * Opens a PKCS#12 file with its passphrase and checks that PaperTidy can sign
 * with it: an RSA private key with its certificate. Expiry is reported, not
 * refused here (the caller decides).
 */
export function readIdentity(p12: Uint8Array, passphrase: string): IdentityRead {
  let asn1: forge.asn1.Asn1
  try {
    asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(p12).toString('binary')))
  } catch {
    return { ok: false, problem: 'NOT_PKCS12' }
  }
  let pfx: forge.pkcs12.Pkcs12Pfx
  try {
    pfx = forge.pkcs12.pkcs12FromAsn1(asn1, false, passphrase)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/password|MAC/i.test(msg)) return { ok: false, problem: 'WRONG_PASSPHRASE' }
    // forge can't decode an elliptic-curve key or certificate.
    if (/OID is not RSA|Cannot read public key/i.test(msg)) return { ok: false, problem: 'UNSUPPORTED_KEY' }
    return { ok: false, problem: 'NOT_PKCS12' }
  }
  const bags = (type: string): forge.pkcs12.Bag[] => pfx.getBags({ bagType: type })[type] ?? []
  const certBags = bags(OID.certBag)
  const keyBags = bags(OID.shroudedKeyBag)
  const plainKeys = bags(OID.keyBag)
  if (keyBags.length === 0)
    return { ok: false, problem: plainKeys.length > 0 ? 'UNSUPPORTED_KEY' : 'NO_PRIVATE_KEY' }
  const key = keyBags[0]?.key
  // forge leaves `key` (and a certificate's `cert`) null for keys it can't read: not RSA.
  if (!key || certBags.some((b) => !b.cert)) return { ok: false, problem: 'UNSUPPORTED_KEY' }
  const certs = certBags.map((b) => b.cert).filter((c): c is forge.pki.Certificate => c !== undefined)
  const own = certs.find((c) => {
    const pub = c.publicKey as forge.pki.rsa.PublicKey
    return pub.n.compareTo(key.n) === 0 && pub.e.compareTo(key.e) === 0
  })
  if (!own) return { ok: false, problem: 'NO_MATCHING_CERTIFICATE' }
  return {
    ok: true,
    certificate: summarize(own),
    certificateDer: certificateDer(own),
    chain: certs.filter((c) => c !== own).map(summarize)
  }
}

/**
 * Signs bytes MuPDF prepared (an incremental update with a placeholder):
 * fills the byte range, makes a detached CMS with SHA-256 over it and writes
 * it into /Contents. The result is the signed file.
 */
export async function signPrepared(
  prepared: Uint8Array,
  p12: Uint8Array,
  passphrase: string,
  signingTime: Date
): Promise<Uint8Array> {
  const place = findPlaceholder(prepared)
  if (!place) throw new Error('The prepared file has no signature placeholder.')
  const { bytes, data } = fillByteRange(prepared, place)
  const der = await new P12Signer(Buffer.from(p12), { passphrase }).sign(Buffer.from(data), signingTime)
  return embedSignature(bytes, place, new Uint8Array(der))
}

function attribute(attrs: forge.pki.CertificateField[], name: string): string | null {
  const a = attrs.find((x) => x.name === name || x.shortName === name)
  return typeof a?.value === 'string' ? a.value : null
}

export function certificateDer(cert: forge.pki.Certificate): Uint8Array {
  return new Uint8Array(Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), 'binary'))
}

export function summarize(cert: forge.pki.Certificate): CertificateSummary {
  const subject = cert.subject.attributes
  const issuer = cert.issuer.attributes
  return {
    commonName: attribute(subject, 'commonName') ?? '(no name)',
    email: attribute(subject, 'emailAddress'),
    organization: attribute(subject, 'organizationName'),
    issuer:
      attribute(issuer, 'commonName') ??
      issuer.map((a) => `${a.shortName ?? a.name}=${String(a.value)}`).join(', '),
    serial: cert.serialNumber,
    notBefore: cert.validity.notBefore.toISOString(),
    notAfter: cert.validity.notAfter.toISOString(),
    fingerprint: createHash('sha256').update(certificateDer(cert)).digest('hex'),
    selfSigned: cert.isIssuer(cert) && safeVerify(cert)
  }
}

function safeVerify(cert: forge.pki.Certificate): boolean {
  try {
    return cert.verify(cert)
  } catch {
    return false
  }
}
