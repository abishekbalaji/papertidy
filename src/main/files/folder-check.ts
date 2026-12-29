import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Whether `url` is a file inside `dir` (or `dir` itself). */
export function insideFolder(url: string, dir: string): boolean {
  try {
    const p = fileURLToPath(url)
    return p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep)
  } catch {
    return false
  }
}
