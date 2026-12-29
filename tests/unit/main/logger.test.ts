import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Logger, scrub } from '../../../src/main/app/logger'
import { LIBRARY_VERSIONS } from '../../../src/shared/constants'

const dir = (): string => mkdtempSync(join(tmpdir(), 'papertidy-log-'))

describe('Logger (M19)', () => {
  it('writes timestamped lines with level and source; multi-line messages stay together', () => {
    const d = dir()
    const log = new Logger(d, { now: () => new Date('2026-10-30T12:00:00Z') })
    log.error('renderer', 'Boom\n  at x.js:1')
    log.info('main', 'PaperTidy 0.0.1 started')
    const text = readFileSync(join(d, 'papertidy.log'), 'utf8')
    const head = '2026-10-30T12:00:00.000Z ERROR [renderer] '
    expect(text).toBe(
      `${head}Boom\n${' '.repeat(head.length)}  at x.js:1\n` +
        '2026-10-30T12:00:00.000Z INFO  [main] PaperTidy 0.0.1 started\n'
    )
  })

  it('rotates past the size limit and keeps only the newest files', () => {
    const d = dir()
    const log = new Logger(d, { maxBytes: 200, keep: 2 })
    for (let i = 0; i < 40; i++) log.warn('main', `line ${i} ${'x'.repeat(40)}`)
    expect(readdirSync(d).sort()).toEqual(['papertidy.1.log', 'papertidy.2.log', 'papertidy.log'])
    expect(readFileSync(join(d, 'papertidy.log'), 'utf8')).toContain('line 39')
    expect(readFileSync(join(d, 'papertidy.2.log'), 'utf8')).not.toContain('line 0 ')
  })

  it('never keeps a password, and limits floods', () => {
    const d = dir()
    let t = Date.parse('2026-10-30T12:00:00Z')
    const log = new Logger(d, { perMinute: 3, now: () => new Date(t) })
    log.error('renderer', 'open failed {"openPassword":"hunter2","x":1} password=s3cret')
    log.warn('renderer', 'a')
    log.warn('renderer', 'b')
    log.warn('renderer', 'c (dropped)')
    t += 61_000
    log.warn('renderer', 'next minute')
    const text = readFileSync(join(d, 'papertidy.log'), 'utf8')
    expect(text).not.toMatch(/hunter2|s3cret/)
    expect(text).toContain('"openPassword":***')
    expect(text).not.toContain('dropped)')
    expect(text).toContain('1 lines dropped')
    expect(text).toContain('next minute')
  })

  it('scrub leaves ordinary text alone; an unwritable folder fails quietly', () => {
    expect(scrub('Saved report.pdf (password protected)')).toBe('Saved report.pdf (password protected)')
    const file = join(dir(), 'a-file')
    writeFileSync(file, '')
    const log = new Logger(join(file, 'nested'))
    expect(() => {
      log.error('main', 'x')
    }).not.toThrow()
    expect(existsSync(join(file, 'nested'))).toBe(false)
  })
})

describe('LIBRARY_VERSIONS (Help > About)', () => {
  it('match the installed packages', () => {
    const version = (pkg: string): string =>
      (
        JSON.parse(readFileSync(join(__dirname, '../../../node_modules', pkg, 'package.json'), 'utf8')) as {
          version: string
        }
      ).version
    expect(LIBRARY_VERSIONS).toEqual({ mupdf: version('mupdf'), tesseract: version('tesseract.js') })
  })
})
