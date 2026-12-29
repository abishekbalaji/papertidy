import type { EngineErrorCode } from '@shared/engine-types'
import {
  restricts,
  securityProblem,
  securityWriteOptions,
  type SecuritySpec
} from '@shared/document/security'
import { mupdfModule } from '../annotations/annotations'
import { saveOutput } from '../core/output'
import { securityInfo } from './properties'

/**
 * Changing a document's security (M13, D-036): the file is rewritten with
 * the new encryption (or none). Changing it needs owner rights: the
 * permissions password, unless the document restricts nothing.
 */

export class SecurityError extends Error {
  constructor(readonly code: EngineErrorCode) {
    super(code)
  }
}

/** The document's bytes with `spec` applied. `password` is one the document opens with (ideally its permissions password). */
export function applySecurity(
  bytes: Uint8Array,
  password: string | undefined,
  spec: SecuritySpec
): Uint8Array {
  if (securityProblem(spec) !== null) throw new SecurityError('BAD_VALUE')
  const doc = mupdfModule().Document.openDocument(bytes, 'application/pdf').asPDF()
  if (!doc) throw new SecurityError('NOT_A_PDF')
  try {
    let as: 'none' | 'user' | 'owner' = 'none'
    if (password !== undefined && password !== '') {
      const level = doc.authenticatePassword(password)
      if (level === 0 && doc.needsPassword()) throw new SecurityError('WRONG_PASSWORD')
      as = (level & 4) !== 0 ? 'owner' : level !== 0 ? 'user' : 'none'
    } else if (doc.needsPassword()) throw new SecurityError('PASSWORD_REQUIRED')
    const current = securityInfo(doc, as)
    if (current.encrypted && as !== 'owner' && restricts(current.permissions))
      throw new SecurityError('PERMISSION_DENIED')
    return saveOutput(doc, password, `garbage=compact,compress,${securityWriteOptions(spec)}`)
  } finally {
    doc.destroy()
  }
}
