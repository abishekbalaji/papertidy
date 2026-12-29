import { describe, expect, it } from 'vitest'
import type { PageText, TextLine } from '../../../src/shared/engine-types'
import { selectionQuads } from '../../../src/shared/annotations/markup'

/** A horizontal line of 10 pt-wide characters at y 100..112 (page space). */
function line(text: string, x0: number, y: number): TextLine {
  const quads: number[] = []
  for (let i = 0; i < text.length; i++) {
    const l = x0 + i * 10
    quads.push(l, y, l + 10, y, l, y + 12, l + 10, y + 12)
  }
  return { text, quads, block: 0, bbox: [x0, y, x0 + text.length * 10, y + 12], wmode: 0 }
}

const page0: PageText = { page: 0, lines: [line('Hello world', 0, 100), line('  second line  ', 0, 120)] }
const page1: PageText = { page: 1, lines: [line('next page', 0, 50)] }

describe('selectionQuads', () => {
  it('one quad per selected line segment, from the first to the last character', () => {
    const r = selectionQuads([page0], { page: 0, line: 0, char: 6 }, { page: 0, line: 0, char: 11 })
    expect(r).toEqual([{ page: 0, quads: [[60, 100, 110, 100, 60, 112, 110, 112]] }])
  })

  it('leaves out spaces at the ends of a segment', () => {
    const r = selectionQuads([page0], { page: 0, line: 0, char: 5 }, { page: 0, line: 1, char: 15 })
    expect(r[0]?.quads).toEqual([
      [60, 100, 110, 100, 60, 112, 110, 112],
      [20, 120, 130, 120, 20, 132, 130, 132]
    ])
  })

  it('splits a selection across pages into one entry per page', () => {
    const r = selectionQuads([page0, page1], { page: 0, line: 1, char: 0 }, { page: 1, line: 0, char: 4 })
    expect(r.map((p) => [p.page, p.quads.length])).toEqual([
      [0, 1],
      [1, 1]
    ])
    expect(r[1]?.quads[0]).toEqual([0, 50, 40, 50, 0, 62, 40, 62])
  })

  it('nothing for a selection of only spaces', () => {
    expect(selectionQuads([page0], { page: 0, line: 1, char: 0 }, { page: 0, line: 1, char: 2 })).toEqual([])
  })
})
