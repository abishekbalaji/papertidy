import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractPdfPaths } from '../../../src/main/files/open-requests'

const cwd = resolve('/home/me/docs')

describe('extractPdfPaths', () => {
  it('packaged: skips the executable and flags, resolves relative paths', () => {
    expect(
      extractPdfPaths(
        [
          '/opt/PaperTidy/papertidy',
          '--papertidy-test-hooks',
          'a.pdf',
          'sub/B.PDF',
          '/abs/c.pdf',
          'notes.txt'
        ],
        cwd,
        true
      )
    ).toEqual([resolve(cwd, 'a.pdf'), resolve(cwd, 'sub/B.PDF'), '/abs/c.pdf'])
  })

  it('dev: also skips the app path', () => {
    expect(extractPdfPaths(['electron', '.', 'x.pdf'], cwd, false)).toEqual([resolve(cwd, 'x.pdf')])
  })

  it('ignores Chromium switches that look like paths', () => {
    expect(extractPdfPaths(['papertidy', '--user-data-dir=/tmp/a.pdf', '--inspect'], cwd, true)).toEqual([])
  })
})
