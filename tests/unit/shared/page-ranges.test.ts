import { describe, expect, it } from 'vitest'
import { formatRanges, parseRangeGroups, parseRanges } from '../../../src/shared/pages/page-ranges'

const pages = (text: string, count = 10) => {
  const r = parseRanges(text, count)
  return r.ok ? r.value : r.message
}

describe('page ranges (M5)', () => {
  it('reads pages, ranges, open ends and keywords', () => {
    expect(pages('1-3,5,8-')).toEqual([0, 1, 2, 4, 7, 8, 9])
    expect(pages(' 2 - 4 ; 9 ')).toEqual([1, 2, 3, 8])
    expect(pages('-3')).toEqual([0, 1, 2])
    expect(pages('5-3')).toEqual([4, 3, 2])
    expect(pages('')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(pages('all', 3)).toEqual([0, 1, 2])
    expect(pages('odd', 5)).toEqual([0, 2, 4])
    expect(pages('even', 5)).toEqual([1, 3])
    expect(pages('2,2')).toEqual([1, 1])
  })

  it('explains what is wrong', () => {
    expect(pages('0')).toBe('There is no page 0: the document has 10 pages.')
    expect(pages('3-12')).toBe('There is no page 12: the document has 10 pages.')
    expect(pages('a-b')).toBe('“a-b” isn’t a page or a range.')
    expect(pages('-')).toBe('“-” isn’t a page or a range.')
    expect(pages('even', 1)).toBe('This document has no even pages.')
  })

  it('groups for split, and formatting back', () => {
    const r = parseRangeGroups('1-3, 5, 8-', 10)
    expect(r.ok && r.value).toEqual([[0, 1, 2], [4], [7, 8, 9]])
    expect(formatRanges([0, 1, 2, 4, 7, 8])).toBe('1-3, 5, 8-9')
    expect(formatRanges([3])).toBe('4')
  })
})
