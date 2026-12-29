import { cpSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * PaperTidy was called Folio until D-049. On its first start it copies what
 * Folio kept (settings, saved signatures, Digital IDs…) from Folio's folder,
 * next to its own. Folio's folder is only read.
 *
 * Unsaved work in Folio's `recovery` folder isn't copied: Folio offers it itself.
 */
const OLD_FOLDER = 'folio'
const NEW_FOLDER = 'papertidy'

/**
 * Chromium's file holding the key (sealed by Windows for this user) that opens
 * the signatures and IDs. Copied last: once it's there, the copying is done.
 */
const KEY_FILE = 'Local State'

const KEPT = [
  'settings.json',
  'recent.json',
  'view-state.json',
  'actions.json',
  'signatures',
  'identities',
  'stamps',
  'tessdata',
  'thumbnails',
  KEY_FILE
]

export interface CarriedOver {
  readonly copied: readonly string[]
  readonly failed: readonly string[]
}

/**
 * Copies Folio's data into `userData`, or returns null when there's nothing to
 * do: not the usual folder, not the first start, or no Folio. Synchronous, and
 * called before the app is ready: Chromium reads the key file right after.
 */
export function carryOverFromFolio(userData: string): CarriedOver | null {
  if (basename(userData).toLowerCase() !== NEW_FOLDER) return null
  const old = join(dirname(userData), OLD_FOLDER)
  if (!existsSync(old) || existsSync(join(userData, KEY_FILE))) return null
  const copied: string[] = []
  const failed: string[] = []
  for (const name of KEPT) {
    if (!existsSync(join(old, name))) continue
    try {
      // What PaperTidy already has wins.
      cpSync(join(old, name), join(userData, name), { recursive: true, force: false })
      copied.push(name)
    } catch {
      failed.push(name)
    }
  }
  return { copied, failed }
}
