import { spawnSync } from 'node:child_process'

/**
 * `pnpm build:os`: the package for the system it runs on (build:win, build:mac
 * or build:linux), so `pnpm ci:smoke` repeats CI's steps locally (M20).
 */
const target = { win32: 'build:win', darwin: 'build:mac', linux: 'build:linux' }[process.platform as string]
if (!target) {
  console.error(`No PaperTidy build for ${process.platform}`)
  process.exit(1)
}
const r = spawnSync('pnpm', [target], { stdio: 'inherit', shell: process.platform === 'win32' })
process.exit(r.status ?? 1)
