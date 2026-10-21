import { basename, dirname, extname, join } from 'node:path'

/** Next to the current file: the same name for Save As, "name copy.pdf" for Save a Copy. */
export function suggestedSavePath(current: string | null, copy: boolean, name?: string): string {
  // A document without a file (M5) suggests its own name, as a plain file name.
  if (!current) return name ? basename(name.replace(/[\\/]/g, '_')) || 'Untitled.pdf' : 'Untitled.pdf'
  if (!copy) return current
  const ext = extname(current)
  return join(dirname(current), `${basename(current, ext)} copy${ext || '.pdf'}`)
}
