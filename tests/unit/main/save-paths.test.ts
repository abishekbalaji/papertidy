import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { suggestedSavePath } from '../../../src/main/files/save-paths'

describe('suggestedSavePath', () => {
  const file = join('docs', 'report.pdf')
  it('Save As suggests the current file; Save a Copy "name copy.pdf" beside it', () => {
    expect(suggestedSavePath(file, 'same')).toBe(file)
    expect(suggestedSavePath(file, 'copy')).toBe(join('docs', 'report copy.pdf'))
    expect(suggestedSavePath(join('docs', 'noext'), 'copy')).toBe(join('docs', 'noext copy.pdf'))
  })
  it('without a current file: Untitled.pdf', () => {
    expect(suggestedSavePath(null, 'copy')).toBe('Untitled.pdf')
  })
  it('a document without a file suggests its own name, never a path (M5)', () => {
    expect(suggestedSavePath(null, 'same', 'Merged.pdf')).toBe('Merged.pdf')
    expect(suggestedSavePath(null, 'same', '../up/Merged.pdf')).toBe('.._up_Merged.pdf')
  })
  it('suggests name_redacted.pdf for a redacted document (M10)', () => {
    expect(suggestedSavePath(join('docs', 'report.pdf'), 'redacted')).toBe(
      join('docs', 'report_redacted.pdf')
    )
    expect(suggestedSavePath(null, 'redacted', 'Merged.pdf')).toBe('Merged_redacted.pdf')
  })
})
