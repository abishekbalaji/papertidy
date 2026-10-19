import { describe, expect, it } from 'vitest'
import { RECOVERY_MAX_BYTES, recoveryAction } from '../../../src/renderer/src/state/core/recovery-policy'

const doc = (over: Partial<Parameters<typeof recoveryAction>[0]> = {}) => ({
  dirty: true,
  version: 3,
  size: 1000,
  written: undefined,
  ...over
})

describe('recoveryAction', () => {
  it('writes unsaved documents that changed since the last write', () => {
    expect(recoveryAction(doc())).toBe('write')
    expect(recoveryAction(doc({ written: { version: 2 } }))).toBe('write')
    expect(recoveryAction(doc({ written: { version: 3 } }))).toBe('none')
  })

  it('removes the entry once the document is clean; nothing to do otherwise', () => {
    expect(recoveryAction(doc({ dirty: false, written: { version: 3 } }))).toBe('remove')
    expect(recoveryAction(doc({ dirty: false }))).toBe('none')
  })

  it('skips files over 200 MB', () => {
    expect(RECOVERY_MAX_BYTES).toBe(200 * 1024 * 1024)
    expect(recoveryAction(doc({ size: RECOVERY_MAX_BYTES }))).toBe('write')
    expect(recoveryAction(doc({ size: RECOVERY_MAX_BYTES + 1 }))).toBe('skip')
  })
})
