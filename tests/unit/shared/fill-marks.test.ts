import { describe, expect, it } from 'vitest'
import { fillMarkSpec, todayText } from '../../../src/shared/annotations/fill-marks'

const page = { width: 612, height: 792 }
const style = { author: 'Me', color: [0, 0, 0], size: 12 }

describe('Fill & Sign marks (M7)', () => {
  it('text is typewriter free text starting at the click, its first line centred on it', () => {
    const s = fillMarkSpec('text', [100, 200], page, style)
    expect(s).toMatchObject({
      type: 'FreeText',
      intent: 'FreeTextTypeWriter',
      borderWidth: 0,
      background: [],
      contents: '',
      size: 12
    })
    if (s.type !== 'FreeText') return
    expect(s.rect[0]).toBe(100)
    expect(s.rect[1]).toBeCloseTo(192.8)
    expect(fillMarkSpec('date', [100, 200], page, style, '10/22/2026')).toMatchObject({
      contents: '10/22/2026'
    })
  })

  it('a check and a cross are ink centred on the click; a dot is a filled circle half the size', () => {
    const check = fillMarkSpec('check', [300, 300], page, style)
    expect(check.type).toBe('Ink')
    if (check.type !== 'Ink') return
    expect(check.ink).toHaveLength(1)
    const xs = check.ink.flat().map((p) => p[0])
    const ys = check.ink.flat().map((p) => p[1])
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(294)
    expect(Math.max(...xs)).toBeLessThanOrEqual(306)
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(294)
    expect(Math.max(...ys)).toBeLessThanOrEqual(306)
    expect(check.borderWidth).toBe(1.5)
    const cross = fillMarkSpec('cross', [300, 300], page, style)
    expect(cross.type === 'Ink' && cross.ink.length).toBe(2)
    expect(fillMarkSpec('dot', [300, 300], page, { ...style, color: [0, 0, 1] })).toEqual({
      author: 'Me',
      color: [0, 0, 1],
      opacity: 1,
      type: 'Circle',
      rect: [297, 297, 303, 303],
      borderWidth: 0,
      interiorColor: [0, 0, 1]
    })
  })

  it('stays on the page near its edges', () => {
    const dot = fillMarkSpec('dot', [0, 792], page, style)
    expect(dot.type === 'Circle' && dot.rect).toEqual([0, 786, 6, 792])
    const text = fillMarkSpec('text', [611, 0], page, style)
    expect(text.type === 'FreeText' && text.rect.slice(0, 2)).toEqual([600, 0])
  })

  it("today's date in the locale's short form", () => {
    expect(todayText(new Date(2026, 9, 22), 'en-US')).toBe('10/22/2026')
    expect(todayText(new Date(2026, 9, 22), 'en-GB')).toBe('22/10/2026')
  })
})
