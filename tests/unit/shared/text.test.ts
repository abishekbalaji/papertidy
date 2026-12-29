import { describe, expect, it } from 'vitest'
import type { TextLine } from '../../../src/shared/engine-types'
import {
  comparePos,
  findMatches,
  foldCase,
  hitTest,
  joinLines,
  orderRange,
  searchPage,
  selectionText,
  wordRange
} from '../../../src/shared/text/text'

/** A horizontal line of 10 pt-wide glyphs, 12 pt tall, top at y. */
function hline(text: string, y: number, x = 0, block = 0): TextLine {
  const quads: number[] = []
  for (let i = 0; i < text.length; i++) {
    const x0 = x + i * 10
    quads.push(x0, y, x0 + 10, y, x0, y + 12, x0 + 10, y + 12)
  }
  return { text, quads, block, bbox: [x, y, x + text.length * 10, y + 12], wmode: 0 }
}

/** The same, rotated 90° clockwise: text runs down the page at column x. */
function vline(text: string, x: number, y = 0): TextLine {
  const quads: number[] = []
  for (let i = 0; i < text.length; i++) {
    const y0 = y + i * 10
    // ul, ur along +y; ll, lr shifted -x (glyph "down" points left)
    quads.push(x, y0, x, y0 + 10, x - 12, y0, x - 12, y0 + 10)
  }
  return { text, quads, block: 0, bbox: [x - 12, y, x, y + text.length * 10], wmode: 0 }
}

describe('positions', () => {
  it('orders by page, line, char', () => {
    const a = { page: 1, line: 2, char: 3 }
    const b = { page: 1, line: 2, char: 4 }
    const c = { page: 2, line: 0, char: 0 }
    expect(comparePos(a, b)).toBeLessThan(0)
    expect(comparePos(c, b)).toBeGreaterThan(0)
    expect(orderRange(c, a)).toEqual([a, c])
  })
})

describe('hitTest', () => {
  const lines = [hline('Hello world', 0), hline('Second line', 20)]

  it('places the caret at the nearest gap between glyphs', () => {
    expect(hitTest(lines, [3, 6])).toMatchObject({ line: 0, char: 0, distance: 0 })
    expect(hitTest(lines, [7, 6])).toMatchObject({ line: 0, char: 1 })
    expect(hitTest(lines, [54, 25])).toMatchObject({ line: 1, char: 5 })
  })

  it('clamps to the line start/end beyond the text', () => {
    expect(hitTest(lines, [500, 6])).toMatchObject({ line: 0, char: 11 })
    expect(hitTest(lines, [-40, 25])).toMatchObject({ line: 1, char: 0 })
  })

  it('between lines picks the closer one; respects maxDistance', () => {
    expect(hitTest(lines, [20, 14])?.line).toBe(0)
    expect(hitTest(lines, [20, 19])?.line).toBe(1)
    expect(hitTest(lines, [20, 200], 20)).toBeNull()
    expect(hitTest([], [0, 0])).toBeNull()
  })

  it('works on rotated text (glyph boxes run down the page)', () => {
    const v = [vline('Rotated', 300, 100)]
    // 3.6 glyphs down the run, inside the glyph box.
    expect(hitTest(v, [294, 136])).toMatchObject({ line: 0, char: 4, distance: 0 })
    expect(hitTest(v, [294, 101])).toMatchObject({ char: 0 })
  })
})

describe('wordRange', () => {
  it('selects words including apostrophes and hyphens', () => {
    const t = "it's a well-known fact."
    expect(t.slice(...wordRange(t, 1))).toBe("it's")
    expect(t.slice(...wordRange(t, 9))).toBe('well-known')
    expect(t.slice(...wordRange(t, 22))).toBe('.')
    expect(t.slice(...wordRange(t, 4))).toBe(' ')
  })
  it('handles non-Latin words', () => {
    const t = 'Привет, мир'
    expect(t.slice(...wordRange(t, 2))).toBe('Привет')
  })
})

describe('joinLines and selectionText (copy)', () => {
  const page = [
    hline('The first offline exam-', 0),
    hline('ple of a hyphen-', 20),
    hline('ated sentence.   ', 40),
    hline('Twenty-', 60),
    hline('Five stays capitalised.', 80)
  ]

  it('rejoins hyphenated words before a lowercase letter, keeps other hyphens', () => {
    expect(joinLines(page).text).toBe(
      'The first offline example of a hyphenated sentence.\nTwenty-\nFive stays capitalised.'
    )
  })

  it('maps every output character back to its source', () => {
    const j = joinLines(page)
    const i = j.text.indexOf('example')
    expect([j.line[i], j.char[i]]).toEqual([0, 18])
    const k = j.text.indexOf('ple')
    expect([j.line[k], j.char[k]]).toEqual([1, 0])
    expect(j.line[j.text.indexOf('\n')]).toBe(-1)
  })

  it('a partial selection ending mid-line keeps the hyphen it reaches', () => {
    expect(joinLines(page, { line: 0, char: 18 }, { line: 0, char: 23 }).text).toBe('exam-')
  })

  it('decomposes leftover ligature characters and drops soft hyphens at line ends', () => {
    expect(joinLines([hline('ﬁne ﬂow', 0)]).text).toBe('fine flow')
    expect(joinLines([hline('Soft­', 0), hline('Ware', 20)]).text).toBe('SoftWare')
  })

  it('across pages, separated by a blank line', () => {
    const pages = [
      { page: 3, lines: [hline('end of page three', 0)] },
      { page: 4, lines: [hline('start of four', 0), hline('second', 20)] }
    ]
    expect(selectionText(pages, { page: 3, line: 0, char: 7 }, { page: 4, line: 0, char: 5 })).toBe(
      'page three\n\nstart'
    )
  })
})

describe('findMatches (search)', () => {
  const text = 'Ledger LEDGER ledgers\nthe ledger-book'
  it('is case-insensitive by default; case-sensitive on request', () => {
    expect(findMatches(text, 'ledger')).toHaveLength(4)
    expect(findMatches(text, 'LEDGER', { caseSensitive: true })).toEqual([[7, 13]])
  })
  it('whole word excludes "ledgers" but not "ledger-book"', () => {
    expect(findMatches(text, 'ledger', { wholeWord: true }).map(([s, e]) => text.slice(s, e))).toEqual([
      'Ledger',
      'LEDGER',
      'ledger'
    ])
  })
  it('query whitespace matches line breaks; regex characters are literal', () => {
    expect(findMatches(text, 'ledgers the')).toEqual([[14, 25]])
    expect(findMatches('a.b axb (c)', 'a.b')).toEqual([[0, 3]])
    expect(findMatches('a.b axb (c)', '(c)')).toEqual([[8, 11]])
    expect(findMatches(text, '   ')).toEqual([])
  })
  it('folds case without shifting offsets', () => {
    const s = 'İstanbul ISTANBUL'
    expect(foldCase(s)).toHaveLength(s.length)
    expect(findMatches('ΓΕΙΆ σου', 'γειά')).toEqual([[0, 4]])
  })
})

describe('searchPage', () => {
  const page = [
    hline('The first offline exam-', 0),
    hline('ple of a hyphen-', 20),
    hline('ated sentence.', 40)
  ]

  it('finds a match spanning a hyphenated line break, with one quad per line', () => {
    const [hit] = searchPage(page, 'hyphenated')
    expect(hit?.start).toEqual({ line: 1, char: 9 })
    expect(hit?.end).toEqual({ line: 2, char: 4 })
    expect(hit?.quads).toHaveLength(2)
    // First quad spans "hyphen" (6 glyphs of 10 pt) on line 1.
    expect(hit?.quads[0]?.[0]).toBe(90)
    expect(hit?.quads[0]?.[2]).toBe(150)
  })

  it('gives context snippets with whitespace flattened', () => {
    const [hit] = searchPage(page, 'example')
    expect(hit?.snippet).toEqual({
      before: 'The first offline ',
      match: 'example',
      after: ' of a hyphenated sentence.'
    })
  })

  it('honours case and whole-word options', () => {
    expect(searchPage(page, 'THE')).toHaveLength(1)
    expect(searchPage(page, 'THE', { caseSensitive: true })).toHaveLength(0)
    expect(searchPage(page, 'exam', { wholeWord: true })).toHaveLength(0)
  })
})
