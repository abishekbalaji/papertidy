import { cpSync, existsSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses'

/**
 * A copy of the packaged app Playwright can drive (D-048): what ships can't
 * be inspected, so the packaged tests turn that one fuse on in a copy. The
 * code, resources and every other fuse are the shipped ones.
 */
export async function testableCopy(exe: string): Promise<string> {
  // The folder (or, on macOS, the .app) the executable belongs to.
  const parts = exe.split(sep)
  const app = parts.findIndex((p) => p.endsWith('.app'))
  const from = app < 0 ? dirname(exe) : parts.slice(0, app + 1).join(sep)
  const to = join(dirname(from), 'testable', basename(from))
  // Made by this script, in the release folder: only ever a copy.
  if (existsSync(to)) rmSync(to, { recursive: true, force: true })
  cpSync(from, to, { recursive: true, verbatimSymlinks: true })
  const copy = join(to, relative(from, exe))
  await flipFuses(copy, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: process.platform === 'darwin',
    [FuseV1Options.EnableNodeCliInspectArguments]: true
  })
  return copy
}
