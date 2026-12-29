import type { MenuState } from '@shared/ipc'

const MAX_LABEL = 60

function label(v: unknown): string | null | undefined {
  if (v === null) return null
  if (typeof v !== 'string') return undefined
  // A plain short label: no control characters, no menu mnemonics.
  let clean = ''
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i)
    if (c >= 0x20 && c !== 0x7f && c !== 0x26 /* & */) clean += String.fromCharCode(c)
  }
  clean = clean.trim().slice(0, MAX_LABEL)
  return clean || null
}

/** Validates menu state from the (untrusted) renderer; null if malformed. */
export function sanitizeMenuState(v: unknown): MenuState | null {
  if (v === null || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const undoLabel = label(o['undoLabel'])
  const redoLabel = label(o['redoLabel'])
  if (undoLabel === undefined || redoLabel === undefined) return null
  return { undoLabel, redoLabel, hasDocument: o['hasDocument'] === true, dirty: o['dirty'] === true }
}
