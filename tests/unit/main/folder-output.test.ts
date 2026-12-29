import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  existingNames,
  isPlainPdfName,
  parseOutputFiles,
  writeOutputs
} from '../../../src/main/files/folder-output'

const buf = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer

describe('split output files (M5)', () => {
  it('only plain PDF file names', () => {
    expect(isPlainPdfName('report-01.pdf')).toBe(true)
    expect(isPlainPdfName('report-01 Part A.PDF')).toBe(true)
    for (const bad of [
      '../x.pdf',
      'a/b.pdf',
      'a\b.pdf',
      'x.txt',
      '.pdf',
      '.hidden.pdf',
      'a:b.pdf',
      'tab\t.pdf',
      'x'.repeat(200) + '.pdf'
    ])
      expect(isPlainPdfName(bad)).toBe(false)
  })

  it('the list must be names with bytes, each name once', () => {
    expect(parseOutputFiles([{ name: 'a.pdf', bytes: buf('x') }])).toHaveLength(1)
    expect(parseOutputFiles([])).toBeNull()
    expect(parseOutputFiles('a.pdf')).toBeNull()
    expect(parseOutputFiles([{ name: 'a.pdf', bytes: 'x' }])).toBeNull()
    expect(
      parseOutputFiles([
        { name: 'a.pdf', bytes: buf('1') },
        { name: 'A.PDF', bytes: buf('2') }
      ])
    ).toBeNull()
  })

  it('finds existing files and writes atomically', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'papertidy-parts-'))
    writeFileSync(join(dir, 'b.pdf'), 'old')
    expect(await existingNames(dir, ['a.pdf', 'b.pdf'])).toEqual(['b.pdf'])
    const files = parseOutputFiles([
      { name: 'a.pdf', bytes: buf('%PDF a') },
      { name: 'b.pdf', bytes: buf('%PDF b') }
    ])
    await writeOutputs(dir, files ?? [])
    expect(readFileSync(join(dir, 'b.pdf'), 'utf8')).toBe('%PDF b')
  })
})
