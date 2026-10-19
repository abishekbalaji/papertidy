import { describe, expect, it } from 'vitest'
import { NO_TEXT_NOTE, formatText, mdEscape } from '../../../src/renderer/src/viewer/core/export-format'

const BS = String.fromCharCode(92) // a single backslash

describe('export text formatting', () => {
  it('plain text: page separators and a note for pages without text', () => {
    expect(formatText(['one', '', 'three'], 'txt', 'T')).toBe(
      `--- Page 1 ---\n\none\n\n--- Page 2 ---\n\n${NO_TEXT_NOTE}\n\n--- Page 3 ---\n\nthree\n`
    )
  })

  it('markdown: title, page headings, escaped content', () => {
    const md = formatText(['# not a heading\n- not a list\n2. not numbered\na*b_c', ''], 'md', 'My Doc')
    expect(md.startsWith('# My Doc\n\n## Page 1\n\n')).toBe(true)
    expect(md).toContain(`${BS}# not a heading\n${BS}- not a list\n2${BS}. not numbered\na${BS}*b${BS}_c`)
    expect(md).toContain(`## Page 2\n\n_${NO_TEXT_NOTE}_`)
  })

  it('escapes once (no double backslashes)', () => {
    expect(mdEscape('- item')).toBe(`${BS}- item`)
    expect(mdEscape(`a${BS}b`)).toBe(`a${BS}${BS}b`)
  })
})
