/** Files over this size aren't copied aside (M3 plan): too slow and too big to write every interval. */
export const RECOVERY_MAX_BYTES = 200 * 1024 * 1024

export type RecoveryAction = 'write' | 'remove' | 'skip' | 'none'

/** What to do with one document at a tick. */
export function recoveryAction(doc: {
  readonly dirty: boolean
  readonly version: number
  readonly size: number
  readonly written: { readonly version: number } | undefined
}): RecoveryAction {
  if (!doc.dirty) return doc.written ? 'remove' : 'none'
  if (doc.size > RECOVERY_MAX_BYTES) return 'skip'
  return doc.written?.version === doc.version ? 'none' : 'write'
}
