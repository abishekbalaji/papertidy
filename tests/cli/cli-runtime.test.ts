import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { fixture } from '../support/fixtures'
import { buildCli, CLI, ELECTRON } from './cli-helpers'

// M18 spikes S77 and S78: the CLI bundle runs under plain node and on
// Folio's own runtime (Electron's, with ELECTRON_RUN_AS_NODE=1), and OCR
// works there from the files beside the bundle.

beforeAll(() => {
  buildCli()
}, 180_000)

describe('the CLI bundle (M18 S77, S78)', () => {
  it('has its files beside it', () => {
    for (const f of [
      'folio.mjs',
      'tesseract-worker.cjs',
      'mupdf-wasm.wasm',
      'tesseract-core-simd-lstm.wasm',
      'lang/eng.traineddata.gz',
      'fonts/NotoSans-Regular.ttf'
    ])
      expect(existsSync(join(CLI, '..', f)), f).toBe(true)
  })

  for (const [name, exe, env] of [
    ['node', process.execPath, {}],
    ['Folio’s runtime', ELECTRON, { ELECTRON_RUN_AS_NODE: '1' }]
  ] as const)
    it(`runs on ${name}`, () => {
      const out = execFileSync(exe, [CLI, 'ocr', fixture('scan300').path], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: 120_000
      })
      expect(out).toContain('Quarterly report')
    }, 120_000)
})
