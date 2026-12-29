import { extname, isAbsolute, resolve } from 'node:path'

/**
 * PDF paths from a command line (first launch or a forwarded second
 * instance). Skips the executable, the app path in dev (`electron .`), and
 * flags. Relative paths resolve against the launching shell's `cwd`.
 */
export function extractPdfPaths(argv: readonly string[], cwd: string, isPackaged: boolean): string[] {
  // Packaged: [exe, ...args]. Dev: [electron, appPath, ...args].
  const args = argv.slice(isPackaged ? 1 : 2)
  const out: string[] = []
  for (const a of args) {
    if (a.startsWith('-')) continue
    if (extname(a).toLowerCase() !== '.pdf') continue
    out.push(isAbsolute(a) ? a : resolve(cwd, a))
  }
  return out
}
