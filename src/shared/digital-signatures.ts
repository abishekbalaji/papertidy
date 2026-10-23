import type { SignaturePayload } from './signatures'

/**
 * Digital signatures (M9): the byte-level part of signing a PDF, and the
 * types the Signatures panel shows.
 *
 * MuPDF writes the signature dictionary with placeholders (D-007): a
 * /ByteRange of 0 and three names of ten asterisks, and /Contents as a hex
 * string of zeros.
 * Signing fills in the byte range (padded with spaces to the same length),
 * hashes everything except the `<…>` of /Contents, and writes the CMS into
 * it as hex, padded with zeros. Nothing moves, so the xref stays right.
 */

/** Bytes reserved for the CMS. A chain of four 4096-bit certificates fits. */
export const SIGNATURE_BYTES = 16384

/** The name MuPDF writes for each unknown /ByteRange number. */
export const BYTE_RANGE_NAME = '**********'

export interface Placeholder {
  /** Where `/ByteRange` starts, and the length of the whole `/ByteRange[…]`. */
  readonly byteRangeAt: number
  readonly byteRangeLength: number
  /** The `<` and one past the `>` of /Contents. */
  readonly contentsAt: number
  readonly contentsEnd: number
}

export type ByteRange = readonly [number, number, number, number]

const BYTE_RANGE = /\/ByteRange\s*\[\s*0\s*\/\*{10}\s*\/\*{10}\s*\/\*{10}\s*\]/g

/** Latin-1 text with one character per byte, so string offsets are byte offsets. */
export function latin1(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 0x8000)))
  return s
}

/**
 * The last unsigned placeholder in the file (the one the latest incremental
 * update added), or null. Its /Contents is the run of zeros nearest to it.
 */
export function findPlaceholder(bytes: Uint8Array, size = SIGNATURE_BYTES): Placeholder | null {
  const text = latin1(bytes)
  let m: RegExpExecArray | null = null
  for (let next = BYTE_RANGE.exec(text); next; next = BYTE_RANGE.exec(text)) m = next
  BYTE_RANGE.lastIndex = 0
  if (!m) return null
  const zeros = `<${'0'.repeat(size * 2)}>`
  // The same dictionary: /Contents comes after /ByteRange as MuPDF sorts keys, but look both ways.
  const after = text.indexOf(zeros, m.index)
  const before = text.lastIndexOf(zeros, m.index)
  const at = after < 0 ? before : before < 0 ? after : after - m.index <= m.index - before ? after : before
  if (at < 0) return null
  return {
    byteRangeAt: m.index,
    byteRangeLength: m[0].length,
    contentsAt: at,
    contentsEnd: at + zeros.length
  }
}

/** The byte range for a placeholder: everything except /Contents' `<…>`. */
export function byteRangeFor(p: Placeholder, fileLength: number): ByteRange {
  return [0, p.contentsAt, p.contentsEnd, fileLength - p.contentsEnd]
}

/**
 * Writes the byte range into a copy of `bytes` and returns it with the data
 * to sign (the two covered parts, joined).
 */
export function fillByteRange(
  bytes: Uint8Array,
  p: Placeholder
): { bytes: Uint8Array; range: ByteRange; data: Uint8Array } {
  const range = byteRangeFor(p, bytes.length)
  // Padded inside the brackets, as Acrobat writes it.
  const text = `/ByteRange[${range.join(' ')}`.padEnd(p.byteRangeLength - 1, ' ') + ']'
  if (text.length > p.byteRangeLength) throw new Error('The byte range does not fit its placeholder.')
  const out = bytes.slice()
  writeLatin1(out, p.byteRangeAt, text)
  return { bytes: out, range, data: coveredBytes(out, range) }
}

/** Writes the CMS (DER) into /Contents as hex, zero-padded. Throws if it doesn't fit. */
export function embedSignature(bytes: Uint8Array, p: Placeholder, der: Uint8Array): Uint8Array {
  const room = p.contentsEnd - p.contentsAt - 2
  if (der.length * 2 > room)
    throw new Error(`The signature needs ${der.length} bytes; ${room / 2} are reserved.`)
  let hex = ''
  for (const b of der) hex += b.toString(16).padStart(2, '0')
  const out = bytes.slice()
  writeLatin1(out, p.contentsAt, `<${hex.padEnd(room, '0')}>`)
  return out
}

/** The bytes a byte range covers, joined. */
export function coveredBytes(bytes: Uint8Array, range: ByteRange): Uint8Array {
  const [a, b, c, d] = range
  const out = new Uint8Array(b + d)
  out.set(bytes.subarray(a, a + b), 0)
  out.set(bytes.subarray(c, c + d), b)
  return out
}

/**
 * Whether `range` is a well-formed signature byte range for a file of
 * `fileLength` bytes: it starts at 0, leaves one gap, and the gap is where
 * /Contents' hex string is (checked by the caller against the file).
 */
export function isSaneByteRange(range: readonly number[], fileLength: number): range is ByteRange {
  if (range.length !== 4 || !range.every((n) => Number.isSafeInteger(n) && n >= 0)) return false
  const [a = 0, b = 0, c = 0, d = 0] = range
  return a === 0 && b > 0 && c > b && c + d <= fileLength
}

function writeLatin1(out: Uint8Array, at: number, text: string): void {
  for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i) & 0xff
}

/** A PDF date (`D:20261023120000+01'00'`) for `date`, in its local offset `offsetMinutes` (east of UTC). */
export function pdfDate(date: Date, offsetMinutes = -date.getTimezoneOffset()): string {
  const local = new Date(date.getTime() + offsetMinutes * 60_000)
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  const base = `D:${p(local.getUTCFullYear(), 4)}${p(local.getUTCMonth() + 1)}${p(local.getUTCDate())}${p(local.getUTCHours())}${p(local.getUTCMinutes())}${p(local.getUTCSeconds())}`
  if (offsetMinutes === 0) return `${base}Z`
  const sign = offsetMinutes > 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  return `${base}${sign}${p(Math.floor(abs / 60))}'${p(abs % 60)}'`
}

/** What Folio shows about a certificate. Names are as written in it; dates are ISO. */
export interface CertificateSummary {
  readonly commonName: string
  readonly email: string | null
  readonly organization: string | null
  /** The issuer's common name (or its whole name when it has none). */
  readonly issuer: string
  /** Hex, as written. */
  readonly serial: string
  readonly notBefore: string
  readonly notAfter: string
  /** SHA-256 of the DER certificate, hex. */
  readonly fingerprint: string
  readonly selfSigned: boolean
}

/** Why a Digital ID file can't be used. */
export type IdentityProblem =
  | 'NOT_PKCS12'
  | 'WRONG_PASSPHRASE'
  | 'NO_PRIVATE_KEY'
  | 'UNSUPPORTED_KEY'
  | 'NO_MATCHING_CERTIFICATE'
  | 'EXPIRED'

export const IDENTITY_PROBLEM_TEXT: Record<IdentityProblem, string> = {
  NOT_PKCS12: 'This is not a PKCS#12 (.p12 or .pfx) Digital ID.',
  WRONG_PASSPHRASE: 'The passphrase is wrong.',
  NO_PRIVATE_KEY: 'This file has no private key, so it can verify but not sign.',
  UNSUPPORTED_KEY:
    'Folio can sign with RSA keys only. This Digital ID uses another key type (such as elliptic curve).',
  NO_MATCHING_CERTIFICATE: 'This file has no certificate for its private key.',
  EXPIRED: 'This Digital ID has expired.'
}

/** Where a signature goes: an empty signature field, or a new field drawn at `rect` (page space). */
export type SignatureTarget =
  | { readonly kind: 'field'; readonly page: number; readonly widget: number }
  | { readonly kind: 'new'; readonly page: number; readonly rect: readonly [number, number, number, number] }

/** What the signature says, and how its box looks. */
export interface SignatureDetails {
  /** The signer's name, from the certificate. */
  readonly name: string
  readonly reason: string | null
  readonly location: string | null
  readonly contactInfo: string | null
  /** When it is signed (ISO); the same time goes into the CMS. */
  readonly signingTime: string
  /** The date as the box shows it (the renderer's locale). */
  readonly dateText: string
  /** An M7 signature drawn on the left of the box, or null for text only. */
  readonly image: SignaturePayload | null
}

/** A Digital ID Folio can sign with (M9). Its private key stays in main. */
export interface DigitalId {
  readonly id: string
  readonly certificate: CertificateSummary
  /** The other certificates in the file (issuers), signer's first. */
  readonly chain: readonly CertificateSummary[]
  readonly source: 'created' | 'imported'
  /** When it was added (ms since 1970). */
  readonly added: number
  /** The passphrase is stored, sealed by the OS keychain. */
  readonly remembered: boolean
  /** The passphrase is known this session (typed, or remembered). */
  readonly unlocked: boolean
}

export interface DigitalIdList {
  readonly ids: readonly DigitalId[]
  /** The OS keychain can seal a passphrase, so "Remember" is offered. */
  readonly canRemember: boolean
}

/** A new self-signed Digital ID, as the Create dialog asks for it. */
export interface NewDigitalId {
  readonly name: string
  readonly email: string
  readonly organization: string
  readonly years: number
  readonly passphrase: string
  readonly remember: boolean
}

export const MIN_PASSPHRASE = 6
export const MAX_ID_YEARS = 20

/** Why a new ID's details can't be used, or null. */
export function checkNewId(n: NewDigitalId): string | null {
  if (!n.name.trim()) return 'Enter a name.'
  if (n.name.trim().length > 64) return 'The name can be at most 64 characters.'
  if (n.email.trim() && !/^[^\s@]+@[^\s@]+$/.test(n.email.trim()))
    return 'That email address doesn’t look right.'
  if (n.organization.trim().length > 64) return 'The organization can be at most 64 characters.'
  if (!Number.isInteger(n.years) || n.years < 1 || n.years > MAX_ID_YEARS)
    return `Choose a validity of 1 to ${MAX_ID_YEARS} years.`
  if (n.passphrase.length < MIN_PASSPHRASE)
    return `The passphrase needs at least ${MIN_PASSPHRASE} characters.`
  return null
}

/** Whether `c` is valid at `at` (ms). */
export function certificateCurrent(c: CertificateSummary, at = Date.now()): boolean {
  return Date.parse(c.notBefore) <= at && at <= Date.parse(c.notAfter)
}

export type IdentityResult = { ok: true; id: DigitalId } | { ok: false; problem: IdentityProblem }
