import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, PACKAGED_APP } from './launch'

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
      'cli/folio.mjs',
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

    // The CLI launcher for this OS, runnable, starting the CLI on Folio's own executable.
    const win = process.platform === 'win32'
    const launcher = join(resources, 'cli', win ? 'folio.cmd' : 'folio')
    expect(existsSync(launcher)).toBe(true)
    if (!win) expect(statSync(launcher).mode & 0o111).not.toBe(0)
    const run = (args: string[]): SpawnSyncReturns<string> =>
      win
        ? spawnSync('cmd.exe', ['/d', '/c', launcher, ...args], { encoding: 'utf8', timeout: 120_000 })
        : spawnSync(launcher, args, { encoding: 'utf8', timeout: 120_000 })
    expect(run(['--help']).stdout).toContain('run-action')
    const out = join(mkdtempSync(join(tmpdir(), 'folio-packaged-')), 'ocr.pdf')
    const r = run(['ocr', fixture('scan300').path, '-o', out, '-q'])
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(out)).toBe(true)
  } finally {
    await app.close()
  }
})
