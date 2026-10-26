import { basename, dirname, extname, join } from 'node:path'

/**
 * Next to the current file: the same name for Save As, "name copy.pdf" for
 * Save a Copy, "name_redacted.pdf" for a redacted document (M10).
 */
export function suggestedSavePath(
  current: string | null,
  kind: 'same' | 'copy' | 'redacted',
  name?: string
): string {
  // A document without a file (M5) suggests its own name, as a plain file name.
  if (!current) {
    const plain = name ? basename(name.replace(/[\\/]/g, '_')) || 'Untitled.pdf' : 'Untitled.pdf'
    if (kind !== 'redacted') return plain
    const ext = extname(plain)
    return `${basename(plain, ext)}_redacted${ext || '.pdf'}`
  }
  if (kind === 'same') return current
  const ext = extname(current)
  const suffix = kind === 'copy' ? ' copy' : '_redacted'
  return join(dirname(current), `${basename(current, ext)}${suffix}${ext || '.pdf'}`)
}
