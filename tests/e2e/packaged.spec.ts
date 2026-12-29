import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses'
import { expect, test } from '@playwright/test'
import { TEST_HOOKS_FLAG } from '../../src/shared/constants'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, PACKAGED_APP } from './launch'

// M20: what the package must carry, checked in the packaged app itself on each
// OS (`pnpm test:e2e:packaged --grep @smoke`, also in CI). Rendering, OCR,
// fonts and printing from the package are the other @smoke tests.

test.skip(!PACKAGED_APP, 'checks a packaged app (pnpm test:e2e:packaged)')

test('the package carries its engine, OCR models, CLI, icon and licences', { tag: '@smoke' }, async () => {
  const app = await launchApp()
  try {
    const { packaged, resources } = await app.evaluate(({ app: a }) => ({
      packaged: a.isPackaged,
      resources: process.resourcesPath
    }))
    expect(packaged).toBe(true)
    const has = (p: string): boolean => existsSync(join(resources, p))
    for (const p of [
      'app.asar',
      'cli/papertidy.mjs',
      'cli/tesseract-worker.cjs',
      'cli/mupdf-wasm.wasm',
      'cli/tesseract-core-simd-lstm.wasm',
      'cli/lang/eng.traineddata.gz',
      'cli/fonts/NotoSans-Regular.ttf',
      'icon.png',
      'licenses/LICENSE',
      'licenses/THIRD-PARTY-NOTICES.txt'
    ])
      expect(has(p), p).toBe(true)
    // Vite bundles every runtime dependency; nothing loose beside the asar.
    expect(has('app')).toBe(false)
    expect(has('app.asar.unpacked/node_modules')).toBe(false)
    expect(readFileSync(join(resources, 'licenses', 'LICENSE'), 'utf8')).toContain(
      'GNU AFFERO GENERAL PUBLIC LICENSE'
    )
    expect(readFileSync(join(resources, 'licenses', 'THIRD-PARTY-NOTICES.txt'), 'utf8')).toMatch(
      /^mupdf 1\.28\.1$/m
    )

    // The CLI launcher for this OS, runnable, starting the CLI on PaperTidy's own executable.
    const win = process.platform === 'win32'
    const launcher = join(resources, 'cli', win ? 'papertidy.cmd' : 'papertidy')
    expect(existsSync(launcher)).toBe(true)
    if (!win) expect(statSync(launcher).mode & 0o111).not.toBe(0)
    const run = (args: string[]): SpawnSyncReturns<string> =>
      win
        ? spawnSync('cmd.exe', ['/d', '/c', launcher, ...args], { encoding: 'utf8', timeout: 120_000 })
        : spawnSync(launcher, args, { encoding: 'utf8', timeout: 120_000 })
    expect(run(['--help']).stdout).toContain('run-action')
    const out = join(mkdtempSync(join(tmpdir(), 'papertidy-packaged-')), 'ocr.pdf')
    const r = run(['ocr', fixture('scan300').path, '-o', out, '-q'])
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(out)).toBe(true)
  } finally {
    await app.close()
  }
})

test(
  'what ships can’t be driven: fuses, inspector, remote debugging and test switches (D-048)',
  { tag: '@smoke' },
  async () => {
    const shipped = process.env['PAPERTIDY_SHIPPED_PATH']
    test.skip(!shipped, 'needs the shipped executable (pnpm test:e2e:packaged sets it)')
    if (!shipped) return
    const wire = await getCurrentFuseWire(shipped)
    // The wire holds '1' or '0' (its FuseState isn't exported).
    const on = (f: FuseV1Options): boolean => Number(wire[f]) === '1'.charCodeAt(0)
    expect({
      // The papertidy command runs on it.
      runAsNode: on(FuseV1Options.RunAsNode),
      nodeOptions: on(FuseV1Options.EnableNodeOptionsEnvironmentVariable),
      inspect: on(FuseV1Options.EnableNodeCliInspectArguments),
      asarIntegrity: on(FuseV1Options.EnableEmbeddedAsarIntegrityValidation),
      onlyAsar: on(FuseV1Options.OnlyLoadAppFromAsar),
      fileExtras: on(FuseV1Options.GrantFileProtocolExtraPrivileges)
    }).toEqual({
      runAsNode: true,
      nodeOptions: false,
      inspect: false,
      asarIntegrity: true,
      onlyAsar: true,
      fileExtras: false
    })

    // It starts (the log says so) and opens neither port.
    const userData = makeTempDir('papertidy-shipped-')
    const app = spawn(shipped, [
      '--inspect=39229',
      `--user-data-dir=${userData}`,
      '--remote-debugging-port=39222',
      TEST_HOOKS_FLAG
    ])
    try {
      const log = join(userData, 'logs', 'papertidy.log')
      await expect
        .poll(() => (existsSync(log) ? readFileSync(log, 'utf8') : ''), { timeout: 30_000 })
        .toContain('started')
      await new Promise((r) => setTimeout(r, 2000))
      expect(app.exitCode).toBeNull()
      for (const port of [39229, 39222]) expect(await listening(port), `port ${port}`).toBe(false)
    } finally {
      app.kill()
    }
  }
)

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect(port, '127.0.0.1')
    s.once('connect', () => {
      s.destroy()
      resolve(true)
    })
    s.once('error', () => {
      resolve(false)
    })
  })
}
