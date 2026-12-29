import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { testableCopy } from './testable-copy'

/**
 * `pnpm test:e2e:packaged`: runs the Playwright suite against the app built by
 * `pnpm build:<os>` (release/<version>/<os>-unpacked) instead of out/: a copy
 * of it that Playwright can drive (testable-copy.ts, D-048). Two or more runs
 * at once (--shard) share the copy of the first: set PAPERTIDY_APP_PATH.
 */
const root = join(__dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  version: string
}
const dir = join(root, 'release', version)
const candidates: Record<string, string[]> = {
  win32: [join(dir, 'win-unpacked', 'PaperTidy.exe')],
  darwin: [
    join(dir, 'mac-arm64', 'PaperTidy.app', 'Contents', 'MacOS', 'PaperTidy'),
    join(dir, 'mac', 'PaperTidy.app', 'Contents', 'MacOS', 'PaperTidy')
  ],
  linux: [join(dir, 'linux-unpacked', 'papertidy')]
}
const exe = (candidates[process.platform] ?? []).find((p) => existsSync(p))
if (!exe) {
  console.error(`No packaged app found under ${dir}. Run pnpm build:<os> first.`)
  process.exit(1)
}
const shipped = exe
async function main(): Promise<void> {
  const testable = process.env['PAPERTIDY_APP_PATH'] ?? (await testableCopy(shipped))
  console.log(`E2E against packaged app: ${testable}`)
  if (process.argv[2] === '--copy-only') return
  const res = spawnSync('pnpm', ['exec', 'playwright', 'test', ...process.argv.slice(2)], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, PAPERTIDY_APP_PATH: testable, PAPERTIDY_SHIPPED_PATH: shipped }
  })
  process.exit(res.status ?? 1)
}
void main()
