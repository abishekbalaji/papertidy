/**
 * Document security (M13, D-036): password encryption and permissions.
 *
 * Permissions are the PDF /P flags (ISO 32000-2, table 22). Bits 1–2 must be
 * 0; bits 7–8 and 13–32 are reserved and must be 1.
 */

export type EncryptionMethod = 'aes-256' | 'aes-128'

export const METHOD_LABELS: Readonly<Record<EncryptionMethod, string>> = {
  'aes-256': 'AES 256-bit (recommended)',
  'aes-128': 'AES 128-bit (for older readers, e.g. Acrobat 7)'
}

export type PrintAllowed = 'none' | 'low' | 'high'

/** What a reader without the permissions password may do. */
export interface Permissions {
  readonly print: PrintAllowed
  readonly copy: boolean
  /** Change page content (modify). */
  readonly edit: boolean
  /** Add and change comments (and fill forms). */
  readonly comments: boolean
  readonly fillForms: boolean
  /** Insert, delete and rotate pages. */
  readonly assemble: boolean
  /** Text for screen readers. */
  readonly accessibility: boolean
}

export const ALL_PERMISSIONS: Permissions = {
  print: 'high',
  copy: true,
  edit: true,
  comments: true,
  fillForms: true,
  assemble: true,
  accessibility: true
}

export type SecuritySpec =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'password'
      readonly method: EncryptionMethod
      /** Needed to open the document; null for none. */
      readonly openPassword: string | null
      /** Lifts the restrictions; null for none (then nothing is restricted). */
      readonly permissionsPassword: string | null
      readonly permissions: Permissions
    }

const BIT = {
  print: 1 << 2,
  edit: 1 << 3,
  copy: 1 << 4,
  comments: 1 << 5,
  fillForms: 1 << 8,
  accessibility: 1 << 9,
  assemble: 1 << 10,
  printHigh: 1 << 11
} as const
const PERMISSION_BITS =
  BIT.print |
  BIT.edit |
  BIT.copy |
  BIT.comments |
  BIT.fillForms |
  BIT.accessibility |
  BIT.assemble |
  BIT.printHigh

/** The /P value (a signed 32-bit integer) for `p`. */
export function permissionsValue(p: Permissions): number {
  // Every reserved bit set (bits 1–2 clear), every permission bit clear…
  let v = ~PERMISSION_BITS & ~0b11
  if (p.print !== 'none') v |= BIT.print
  if (p.print === 'high') v |= BIT.printHigh
  if (p.edit) v |= BIT.edit
  if (p.copy) v |= BIT.copy
  if (p.comments) v |= BIT.comments
  // Comments include filling forms (bit 6 allows both, ISO 32000-2 table 22).
  if (p.fillForms || p.comments) v |= BIT.fillForms
  if (p.accessibility) v |= BIT.accessibility
  if (p.assemble) v |= BIT.assemble
  return v | 0
}

/** The permissions a /P value grants. */
export function permissionsFrom(v: number): Permissions {
  const has = (b: number): boolean => (v & b) !== 0
  return {
    print: !has(BIT.print) ? 'none' : has(BIT.printHigh) ? 'high' : 'low',
    copy: has(BIT.copy),
    edit: has(BIT.edit),
    comments: has(BIT.comments),
    // Bit 6 (comments) also allows filling forms; MuPDF's hasPermission('form') reads bit 9 only (D-003).
    fillForms: has(BIT.fillForms) || has(BIT.comments),
    assemble: has(BIT.assemble),
    accessibility: has(BIT.accessibility)
  }
}

export const restricts = (p: Permissions): boolean =>
  p.print !== 'high' || !p.copy || !p.edit || !p.comments || !p.fillForms || !p.assemble || !p.accessibility

/** AES-256 takes Unicode passwords (UTF-8, up to 127 bytes); AES-128 only Latin-1 (PDFDocEncoding), up to 32. */
function passwordProblem(pw: string, method: EncryptionMethod, which: string): string | null {
  if (pw === '') return `The ${which} can’t be empty.`
  if (PASSWORD_FORBIDDEN.test(pw)) return `The ${which} can’t contain a comma.`
  if (method === 'aes-256') {
    if (new TextEncoder().encode(pw).length > 127) return `The ${which} is too long (at most 127 bytes).`
  } else {
    if (pw.length > 32) return `The ${which} is too long for AES 128-bit (at most 32 characters).`
    // Printable ASCII and Latin-1 only.
    if (!/^[\x20-\x7e\xa0-\xff]*$/.test(pw))
      return 'AES 128-bit passwords can use only Latin letters, digits and symbols; choose AES 256-bit for other characters.'
  }
  return null
}

/** Why `spec` can't be applied, or null. Confirmations are checked by the dialog. */
export function securityProblem(spec: SecuritySpec): string | null {
  if (spec.kind === 'none') return null
  const { openPassword: open, permissionsPassword: owner, method } = spec
  if (open === null && owner === null) return 'Set an open password, a permissions password, or both.'
  if (open !== null) {
    const p = passwordProblem(open, method, 'open password')
    if (p) return p
  }
  if (owner !== null) {
    const p = passwordProblem(owner, method, 'permissions password')
    if (p) return p
  }
  if (open !== null && owner !== null && open === owner)
    return 'The permissions password must be different from the open password.'
  if (owner === null && restricts(spec.permissions))
    return 'Restricting printing or editing needs a permissions password.'
  return null
}

/** MuPDF write options for `spec` (a full rewrite). Passwords are written as given; MuPDF encodes them. */
export function securityWriteOptions(spec: SecuritySpec): string {
  if (spec.kind === 'none') return 'encrypt=none'
  const parts = [`encrypt=${spec.method}`]
  // Commas end an option in MuPDF's option strings: passwords with commas are refused by the dialog.
  if (spec.openPassword !== null) parts.push(`user-password=${spec.openPassword}`)
  // Without a permissions password the owner password would be empty, and an empty owner password
  // opens the file in any reader that tries it (pypdf does): the open password stands in for it.
  const owner = spec.permissionsPassword ?? spec.openPassword
  if (owner !== null) parts.push(`owner-password=${owner}`)
  parts.push(
    `permissions=${permissionsValue(spec.permissionsPassword === null ? ALL_PERMISSIONS : spec.permissions)}`
  )
  return parts.join(',')
}

/** Characters MuPDF's option strings can't carry in a value. */
export const PASSWORD_FORBIDDEN = /[,]/

/** The document's security as read back. */
export interface SecurityInfo {
  readonly encrypted: boolean
  /** MuPDF's description, e.g. "Standard V5 R6 256-bit AES". */
  readonly method: string | null
  readonly hasOpenPassword: boolean
  readonly permissions: Permissions
  /** Opened with the permissions password (or nothing is restricted): security may be changed. */
  readonly canChange: boolean
}

/** The password to reopen the document with after `spec`: the permissions password gives full rights. */
export function reopenPassword(spec: SecuritySpec): string | undefined {
  if (spec.kind === 'none') return undefined
  return spec.permissionsPassword ?? spec.openPassword ?? undefined
}
