import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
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

const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }

/** The packaged app's CLI launcher, when `pnpm build:<os>` has made one. */
export const PACKAGED_LAUNCHER: string | null =
  [
    join(ROOT, 'release', version, 'win-unpacked', 'resources', 'cli', 'folio.cmd'),
    join(ROOT, 'release', version, 'mac-arm64', 'Folio.app', 'Contents', 'Resources', 'cli', 'folio'),
    join(ROOT, 'release', version, 'mac', 'Folio.app', 'Contents', 'Resources', 'cli', 'folio'),
    join(ROOT, 'release', version, 'linux-unpacked', 'resources', 'cli', 'folio')
  ].find((p) => existsSync(p) && p.endsWith('.cmd') === (process.platform === 'win32')) ?? null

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
