import { basename, dirname, extname, join } from 'node:path'

/** Next to the current file: the same name for Save As, "name copy.pdf" for Save a Copy. */
export function suggestedSavePath(current: string | null, copy: boolean): string {
  if (!current) return 'Untitled.pdf'
  if (!copy) return current
  const ext = extname(current)
  return join(dirname(current), `${basename(current, ext)} copy${ext || '.pdf'}`)
}
