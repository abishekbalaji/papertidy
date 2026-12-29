import { describe, expect, it } from 'vitest'
import { familyKey, fontCandidates, missingInPlace } from '../../src/shared/text/font-match'
import type { FontFamily } from '../../src/shared/text/fonts'

const line = (
  name: string,
  style: Partial<{ bold: boolean; italic: boolean; serif: boolean; mono: boolean }> = {}
) => ({
  font: { name, bold: false, italic: false, serif: false, mono: false, ...style }
})

const sys = (name: string): FontFamily => ({
  name,
  source: 'system',
  regular: { kind: 'system', path: `/f/${name}.ttf`, index: 0, postscriptName: name.replace(/ /g, '') }
})

describe('closest font for a replaced line (X1)', () => {
  it('reads a family from a PDF font name', () => {
    expect(familyKey('ABCDEF+TimesNewRomanPS-BoldItalicMT')).toBe('timesnewroman')
    expect(familyKey('ArialMT')).toBe('arial')
    expect(familyKey('Arial,Bold')).toBe('arial')
    expect(familyKey('NotoSans-Regular')).toBe('notosans')
    expect(familyKey('Times New Roman')).toBe('timesnewroman')
    expect(familyKey('Helvetica-Bold')).toBe('helvetica')
  })

  it('same family by name first: bundled, then this computer’s, in the line’s style', () => {
    expect(
      fontCandidates(line('XYZABC+NotoSerif-Bold', { bold: true, serif: true }), [], 'x')[0]?.font
    ).toEqual({
      kind: 'bundled',
      id: 'noto-serif-bold'
    })
    const georgia = sys('Georgia')
    const first = fontCandidates(line('Georgia-Italic', { italic: true, serif: true }), [georgia], 'x')[0]
    expect(first?.family.name).toBe('Georgia')
    expect(first?.byName).toBe(true)
  })

  it('the standard 14 by name or style; Noto when the text isn’t WinAnsi', () => {
    expect(fontCandidates(line('ArialMT'), [], 'hello')[0]?.font).toEqual({
      kind: 'standard',
      name: 'Helvetica'
    })
    expect(fontCandidates(line('Garamond', { serif: true, bold: true }), [], 'hello')[0]?.font).toEqual({
      kind: 'standard',
      name: 'Times-Bold'
    })
    expect(fontCandidates(line('Consolas', { mono: true }), [], 'x = 1')[0]?.family.name).toBe('Courier')
    const greek = fontCandidates(line('Garamond', { serif: true }), [], 'Ωμέγα')
    expect(greek[0]?.family.name).toBe('Noto Serif')
    expect(greek.map((m) => m.family.name)).not.toContain('Times')
    expect(greek.at(-1)?.family.name).toBe('Noto Sans')
  })

  it('what a line’s own font can’t show (spaces always can)', () => {
    expect(missingInPlace('abc', 'a b c d d e')).toEqual(['d', 'e'])
    expect(missingInPlace(new Set(['x']), 'x x')).toEqual([])
  })
})
