import { describe, expect, it } from 'vitest'
import { formatLabel, labelsFor, pageForInput, plainNumbers } from '../../../src/shared/pages/page-labels'

describe('page labels (M5)', () => {
  it('formats every style', () => {
    expect([1, 4, 9, 14, 40, 1994].map((n) => formatLabel('r', '', n))).toEqual([
      'i',
      'iv',
      'ix',
      'xiv',
      'xl',
      'mcmxciv'
    ])
    expect(formatLabel('R', 'Part ', 3)).toBe('Part III')
    expect([1, 26, 27, 53].map((n) => formatLabel('a', '', n))).toEqual(['a', 'z', 'aa', 'aaa'])
    expect(formatLabel('A', 'A-', 2)).toBe('A-B')
    expect(formatLabel('D', 'p', 7)).toBe('p7')
    expect(formatLabel('none', 'Cover', 1)).toBe('Cover')
  })

  it('ranges run until the next one; pages before the first are numbered', () => {
    expect(
      labelsFor(
        [
          { start: 4, style: 'D', prefix: '', first: 1 },
          { start: 1, style: 'r', prefix: '', first: 1 }
        ],
        7
      )
    ).toEqual(['1', 'i', 'ii', 'iii', '1', '2', '3'])
    expect(plainNumbers(labelsFor([], 3))).toBe(true)
  })

  it('typed text: a label first, then a page number', () => {
    const labels = ['i', 'ii', '1', '2', 'A-1']
    expect(pageForInput('ii', labels, 5)).toBe(1)
    expect(pageForInput('1', labels, 5)).toBe(2)
    expect(pageForInput('a-1', labels, 5)).toBe(4)
    expect(pageForInput('5', labels, 5)).toBe(4)
    expect(pageForInput('9', labels, 5)).toBe(-1)
    expect(pageForInput('  ', labels, 5)).toBe(-1)
  })
})
