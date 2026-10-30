import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = join(__dirname, '..', '..')

/** The built CLI (out/cli/folio.mjs). */
export const CLI = join(ROOT, 'out', 'cli', 'folio.mjs')

/** Electron's executable, for running the CLI on Folio's own runtime. */
export const ELECTRON = join(
  ROOT,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32'
    ? 'electron.exe'
    : process.platform === 'darwin'
      ? 'Electron.app/Contents/MacOS/Electron'
      : 'electron'
)

let built = false

/** Builds the CLI once per test run. */
export function buildCli(): void {
  if (built) return
  execFileSync(
    process.execPath,
    [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(ROOT, 'scripts', 'build-cli.ts')],
    {
      cwd: ROOT,
      stdio: 'pipe'
    }
  )
  built = true
}
