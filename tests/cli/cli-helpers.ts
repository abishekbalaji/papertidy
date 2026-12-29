import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const ROOT = join(__dirname, '..', '..')

/** The built CLI (out/cli/papertidy.mjs). */
export const CLI = join(ROOT, 'out', 'cli', 'papertidy.mjs')

/**
 * Electron's executable, for running the CLI on PaperTidy's own runtime.
 * Through `require('electron')`: Electron 44 downloads its binary the first
 * time it's asked for, and a fresh install (CI) has none until then.
 */
export const ELECTRON = createRequire(__filename)('electron') as unknown as string

const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }

/** The packaged app's CLI launcher, when `pnpm build:<os>` has made one. */
export const PACKAGED_LAUNCHER: string | null =
  [
    join(ROOT, 'release', version, 'win-unpacked', 'resources', 'cli', 'papertidy.cmd'),
    join(ROOT, 'release', version, 'mac-arm64', 'PaperTidy.app', 'Contents', 'Resources', 'cli', 'papertidy'),
    join(ROOT, 'release', version, 'mac', 'PaperTidy.app', 'Contents', 'Resources', 'cli', 'papertidy'),
    join(ROOT, 'release', version, 'linux-unpacked', 'resources', 'cli', 'papertidy')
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
