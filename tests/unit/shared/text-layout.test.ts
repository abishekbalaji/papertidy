import { describe, expect, it } from 'vitest'
import { layoutText } from '../../../src/shared/text/text-layout'
import { fontKey, systemFamilies, winAnsiByte, type SystemFontInfo } from '../../../src/shared/text/fonts'

/** Every character 1 pt wide. */
const mono = (s: string): number => Array.from(s).length

describe('text layout (M8)', () => {
  it('wraps at spaces, keeps paragraphs, and breaks words wider than the line', () => {
    expect(layoutText('one two three four', 9, 'left', mono).map((l) => l.text)).toEqual([
      'one two',
      'three',
      'four'
    ])
    expect(layoutText('first\n\nthird', 20, 'left', mono).map((l) => l.text)).toEqual(['first', '', 'third'])
    expect(layoutText('abcdefghij xy', 4, 'left', mono).map((l) => l.text)).toEqual([
      'abcd',
      'efgh',
      'ij',
      'xy'
    ])
  })

  it('places lines for each alignment; justify stretches all but the paragraph’s last line', () => {
    expect(layoutText('ab', 10, 'center', mono)[0]).toMatchObject({ x: 4, width: 2 })
    expect(layoutText('ab', 10, 'right', mono)[0]).toMatchObject({ x: 8 })
    const j = layoutText('aa bb cc dd', 6, 'justify', mono)
    expect(j.map((l) => [l.text, l.wordSpace])).toEqual([
      ['aa bb', 1],
      ['cc dd', 0]
    ])
  })
})

describe('font model (M8)', () => {
  it('WinAnsi covers Latin-1 and the 0x80 block, nothing else', () => {
    expect(winAnsiByte('A')).toBe(0x41)
    expect(winAnsiByte('é')).toBe(0xe9)
    expect(winAnsiByte('€')).toBe(0x80)
    expect(winAnsiByte('“')).toBe(0x93)
    expect(winAnsiByte('Ж')).toBeNull()
    expect(winAnsiByte('\u0081')).toBeNull()
  })

  it('groups system faces into families, nearest weights, and drops fonts that may not be embedded', () => {
    const face = (
      family: string,
      weight: number,
      italic: boolean,
      path: string,
      embeddable = true
    ): SystemFontInfo => ({
      family,
      style: '',
      weight,
      italic,
      embeddable,
      path,
      index: 0,
      postscriptName: path
    })
    const fams = systemFamilies([
      face('Lato', 300, false, 'light'),
      face('Lato', 400, false, 'regular'),
      face('Lato', 700, false, 'bold'),
      face('Lato', 400, true, 'italic'),
      face('Locked', 400, false, 'locked', false),
      face('Thin', 100, false, 'thin')
    ])
    expect(fams.map((f) => f.name)).toEqual(['Lato', 'Thin'])
    const [lato] = fams
    expect(
      [lato?.regular, lato?.bold, lato?.italic, lato?.boldItalic].map((r) => (r ? fontKey(r) : null))
    ).toEqual(['sys:regular#0', 'sys:bold#0', 'sys:italic#0', null])
  })
})
