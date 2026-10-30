import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRINT,
  FIT_MARGIN,
  defaultPaper,
  placePage,
  sanitizePrintOptions,
  sheetSize
} from '../../../src/shared/print'

const LETTER = { width: 612, height: 792 }
const A4_LANDSCAPE = { width: 842, height: 595 }

describe('print layout (M17)', () => {
  it('fit: inside the margin, centred; a landscape page turns onto a portrait sheet', () => {
    const p = placePage(LETTER, LETTER, { scale: { mode: 'fit' }, autoRotate: true, center: true })
    expect(p.rotate).toBe(0)
    // The width decides: 576 / 612.
    expect(p.scale).toBeCloseTo((612 - 2 * FIT_MARGIN) / 612, 6)
    expect(p.x).toBeCloseTo(FIT_MARGIN, 6)
    expect(p.y).toBeCloseTo((792 - 792 * p.scale) / 2, 6)

    const l = placePage(A4_LANDSCAPE, LETTER, { scale: { mode: 'fit' }, autoRotate: true, center: true })
    expect(l.rotate).toBe(90)
    // Turned, it is 595 wide and 842 tall: height decides.
    expect(l.scale).toBeCloseTo(Math.min((612 - 36) / 595, (792 - 36) / 842), 6)
    expect(l.y).toBeCloseTo(FIT_MARGIN, 6)
    // Without auto-rotate it stays wide and shrinks to the width.
    const n = placePage(A4_LANDSCAPE, LETTER, { scale: { mode: 'fit' }, autoRotate: false, center: true })
    expect(n.rotate).toBe(0)
    expect(n.scale).toBeCloseTo((612 - 36) / 842, 6)
  })

  it('actual and custom sizes; not centred goes to the top-left', () => {
    const card = { width: 288, height: 180 }
    const a = placePage(card, LETTER, { scale: { mode: 'actual' }, autoRotate: false, center: true })
    expect(a).toEqual({ rotate: 0, scale: 1, x: (612 - 288) / 2, y: (792 - 180) / 2 })
    const c = placePage(card, LETTER, {
      scale: { mode: 'custom', percent: 150 },
      autoRotate: false,
      center: false
    })
    expect(c).toEqual({ rotate: 0, scale: 1.5, x: 0, y: 0 })
    // A square page never turns.
    expect(
      placePage({ width: 500, height: 500 }, LETTER, {
        scale: { mode: 'fit' },
        autoRotate: true,
        center: true
      }).rotate
    ).toBe(0)
    expect(sheetSize({ paper: 'A4', landscape: true })).toEqual({ width: 842, height: 595 })
  })

  it('options: known values only, clamped', () => {
    expect(sanitizePrintOptions({})).toEqual(DEFAULT_PRINT)
    expect(
      sanitizePrintOptions({
        printer: 'Office',
        copies: 5000,
        paper: 'B5',
        scale: { mode: 'custom', percent: 1000 },
        dpi: 1200,
        grayscale: 'yes'
      })
    ).toMatchObject({
      printer: 'Office',
      copies: 999,
      paper: 'Letter',
      scale: { mode: 'custom', percent: 400 },
      dpi: 300,
      grayscale: false
    })
    expect(sanitizePrintOptions({ copies: 0 }).copies).toBe(1)
  })

  it('the paper to suggest: the page’s own standard size, else by region', () => {
    expect(defaultPaper({ width: 595.3, height: 841.9 }, 'en-US')).toBe('A4')
    expect(defaultPaper({ width: 842, height: 595 }, 'en-US')).toBe('A4')
    expect(defaultPaper({ width: 612, height: 792 }, 'de-DE')).toBe('Letter')
    expect(defaultPaper({ width: 288, height: 180 }, 'en-US')).toBe('Letter')
    expect(defaultPaper({ width: 288, height: 180 }, 'en-GB')).toBe('A4')
    expect(defaultPaper(null, 'fr')).toBe('A4')
  })
})
