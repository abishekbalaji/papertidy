import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { suggestedSavePath } from '../../../src/main/save-paths'

describe('suggestedSavePath', () => {
  const file = join('docs', 'report.pdf')
  it('Save As suggests the current file; Save a Copy "name copy.pdf" beside it', () => {
    expect(suggestedSavePath(file, false)).toBe(file)
    expect(suggestedSavePath(file, true)).toBe(join('docs', 'report copy.pdf'))
    expect(suggestedSavePath(join('docs', 'noext'), true)).toBe(join('docs', 'noext copy.pdf'))
  })
  it('without a current file: Untitled.pdf', () => {
    expect(suggestedSavePath(null, true)).toBe('Untitled.pdf')
  })
})
