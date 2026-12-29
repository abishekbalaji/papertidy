import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { runCli, type Io } from '../../src/cli/commands'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { actionFileText, newStep } from '../../src/shared/automation/actions'
import { fixture } from '../support/fixtures'
import { buildCli, CLI, ELECTRON, PACKAGED_LAUNCHER } from './cli-helpers'

// `papertidy <command>` (M18). Most run from source through runCli; the
// acceptance batch runs the built CLI under node. Spikes S77 and S78: the
// built bundle runs under node and on PaperTidy's own runtime (Electron's,
// ELECTRON_RUN_AS_NODE=1), OCR included, from the files beside it.

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const temp = (): string => mkdtempSync(join(tmpdir(), 'papertidy-cli-'))

async function papertidy(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = ''
  let err = ''
  const io: Io = {
    out: (t) => (out += t),
    err: (t) => (err += t)
  }
  const code = await runCli(argv, io)
  return { code, out, err }
}

function doc(path: string, password?: string): { pages: number; text: string; locked: boolean } {
  const d = mupdf.Document.openDocument(readFileSync(path), 'application/pdf')
  const locked = d.needsPassword()
  if (password) d.authenticatePassword(password)
  let text = ''
  if (!locked || password)
    for (let i = 0; i < d.countPages(); i++) text += d.loadPage(i).toStructuredText('').asText()
  const pages = d.countPages()
  d.destroy()
  return { pages, text, locked }
}

describe('papertidy <command> (M18)', () => {
  it('help and usage errors', async () => {
    expect((await papertidy()).code).toBe(2)
    const help = await papertidy('--help')
    expect(help.code).toBe(0)
    expect(help.out).toContain('run-action <action>')
    const bad = await papertidy('shred', 'x.pdf', '-o', 'y.pdf')
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('Unknown command')
    expect((await papertidy('compress', fixture('simple').path)).code).toBe(2)
  })

  it('merge; never over an input; never over a file without --overwrite', async () => {
    const dir = temp()
    const out = join(dir, 'merged.pdf')
    const r = await papertidy('merge', fixture('printMix').path, fixture('simple').path, '-o', out, '--quiet')
    expect(r.code).toBe(0)
    expect(doc(out).pages).toBe(3 + doc(fixture('simple').path).pages)
    expect((await papertidy('merge', fixture('printMix').path, fixture('simple').path, '-o', out)).code).toBe(
      2
    )
    const copy = join(dir, 'a.pdf')
    copyFileSync(fixture('simple').path, copy)
    const over = await papertidy('merge', copy, fixture('printMix').path, '-o', copy, '--overwrite')
    expect(over.code).toBe(2)
    expect(over.err).toContain('replace an input')
  })

  it('split every N, by ranges, at bookmarks', async () => {
    const dir = temp()
    expect((await papertidy('split', fixture('printMix').path, '-o', dir, '--every', '2', '-q')).code).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(['print-mix-01.pdf', 'print-mix-02.pdf'])
    const d2 = temp()
    expect(
      (await papertidy('split', fixture('printMix').path, '-o', d2, '--ranges', '1,2-3', '-q')).code
    ).toBe(0)
    expect(readdirSync(d2).map((f) => doc(join(d2, f)).pages)).toEqual([1, 2])
    const d3 = temp()
    expect((await papertidy('split', fixture('outline').path, '-o', d3, '--bookmarks', '-q')).code).toBe(0)
    expect(readdirSync(d3).length).toBeGreaterThanOrEqual(2)
    expect(
      (await papertidy('split', fixture('printMix').path, '-o', d3, '--every', '2', '--bookmarks')).code
    ).toBe(2)
  })

  it('compress, encrypt, watermark; several inputs into a folder', async () => {
    const dir = temp()
    const small = join(dir, 'small.pdf')
    expect(
      (await papertidy('compress', fixture('bloated').path, '-o', small, '--preset', 'smallest', '-q')).code
    ).toBe(0)
    expect(readFileSync(small).length).toBeLessThan(readFileSync(fixture('bloated').path).length)
    const locked = join(dir, 'locked.pdf')
    expect(
      (await papertidy('encrypt', fixture('simple').path, '-o', locked, '--open-password', 'open', '-q')).code
    ).toBe(0)
    expect(doc(locked).locked).toBe(true)
    expect(doc(locked, 'open').pages).toBeGreaterThan(0)
    const marked = temp()
    const r = await papertidy(
      'watermark',
      fixture('simple').path,
      fixture('printMix').path,
      '-o',
      marked,
      '--text',
      'CONFIDENTIAL',
      '-q'
    )
    expect(r.code).toBe(0)
    expect(readdirSync(marked).sort()).toEqual(['papertidy-batch-log.txt', 'print-mix.pdf', 'simple.pdf'])
    expect(doc(join(marked, 'print-mix.pdf')).text).toContain('CONFIDENTIAL')
    // A protected input without --password fails; with it, works.
    const enc = await papertidy('watermark', locked, '-o', join(dir, 'wm.pdf'), '--text', 'X', '-q')
    expect(enc.code).toBe(1)
    expect(enc.err).toContain('needs a password')
    expect(
      (
        await papertidy(
          'watermark',
          locked,
          '-o',
          join(dir, 'wm.pdf'),
          '--text',
          'X',
          '--password',
          'open',
          '-q'
        )
      ).code
    ).toBe(0)
  })

  it('ocr makes a scan searchable', async () => {
    const out = join(temp(), 'ocr.pdf')
    const r = await papertidy('ocr', fixture('scan300').path, '-o', out, '--lang', 'eng', '-q')
    expect(r.code).toBe(0)
    expect(doc(out).text).toContain('Quarterly report')
    expect(
      (await papertidy('ocr', fixture('scan300').path, '-o', join(temp(), 'x.pdf'), '--lang', 'klingon')).code
    ).toBe(1)
  }, 120_000)

  it('run-action with the built CLI: 20 files with one damaged, 19 done, the failure reported, exit 1', () => {
    buildCli()
    const input = temp()
    for (let i = 1; i <= 20; i++) {
      if (i === 7) writeFileSync(join(input, 'file-07.pdf'), '%PDF-1.4\nnot really a pdf')
      else copyFileSync(fixture('simple').path, join(input, `file-${String(i).padStart(2, '0')}.pdf`))
    }
    const actionFile = join(temp(), 'stamp.papertidy-action.json')
    writeFileSync(
      actionFile,
      actionFileText({ id: 'stamp', name: 'Stamp', steps: [newStep('watermark'), newStep('headerFooter')] })
    )
    const out = temp()
    const r = spawnSync(process.execPath, [CLI, 'run-action', actionFile, input, '-o', out, '-q'], {
      encoding: 'utf8',
      timeout: 120_000
    })
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('FAILED')
    expect(r.stderr).toContain('file-07.pdf')
    const written = readdirSync(out).filter((f) => f.endsWith('.pdf'))
    expect(written).toHaveLength(19)
    expect(written).toContain('file-20-Stamp.pdf')
    const log = readFileSync(join(out, 'papertidy-batch-log.txt'), 'utf8')
    expect(log).toContain('done: 19; failed: 1')
    expect(existsSync(join(out, 'file-07-Stamp.pdf'))).toBe(false)
  }, 180_000)

  for (const [name, exe, env] of [
    ['node', process.execPath, {}],
    ['PaperTidy’s runtime', ELECTRON, { ELECTRON_RUN_AS_NODE: '1' }]
  ] as const)
    it(`the built CLI runs on ${name}, OCR from the files beside it (S77, S78)`, () => {
      buildCli()
      for (const f of [
        'tesseract-worker.cjs',
        'mupdf-wasm.wasm',
        'tesseract-core-simd-lstm.wasm',
        'lang/eng.traineddata.gz',
        'fonts/NotoSans-Regular.ttf'
      ])
        expect(existsSync(join(CLI, '..', f)), f).toBe(true)
      const out = join(temp(), 'ocr.pdf')
      const r = spawnSync(exe, [CLI, 'ocr', fixture('scan300').path, '-o', out, '-q'], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
        timeout: 120_000
      })
      expect(r.status, r.stderr).toBe(0)
      expect(doc(out).text).toContain('Quarterly report')
    }, 180_000)

  // After `pnpm build:<os>`: the launcher the package carries starts the CLI on PaperTidy's executable.
  it.runIf(PACKAGED_LAUNCHER !== null)(
    'the packaged papertidy launcher',
    () => {
      const launcher = PACKAGED_LAUNCHER ?? ''
      // A .cmd runs through cmd.exe.
      const run = (args: string[]): SpawnSyncReturns<string> =>
        process.platform === 'win32'
          ? spawnSync('cmd.exe', ['/d', '/c', launcher, ...args], { encoding: 'utf8', timeout: 120_000 })
          : spawnSync(launcher, args, { encoding: 'utf8', timeout: 120_000 })
      const out = join(temp(), 'ocr.pdf')
      const r = run(['ocr', fixture('scan300').path, '-o', out, '-q'])
      expect(r.status, r.stderr).toBe(0)
      expect(doc(out).text).toContain('Quarterly report')
      expect(run(['--help']).stdout).toContain('run-action')
    },
    180_000
  )
})
