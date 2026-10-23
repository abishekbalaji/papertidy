import { describe, expect, it } from 'vitest'
import { anchorCentre, drawMatrix } from '../../../src/shared/decorations'

const apply = (m: readonly number[], u: number, v: number): [number, number] => [
  Math.round(((m[0] ?? 0) * u + (m[2] ?? 0) * v + (m[4] ?? 0)) * 1000) / 1000 + 0,
  Math.round(((m[1] ?? 0) * u + (m[3] ?? 0) * v + (m[5] ?? 0)) * 1000) / 1000 + 0
]

describe('decoration placement (M8)', () => {
  it('draws a form centred, upright, y flipped to page space', () => {
    const m = drawMatrix(300, 400, 100, 20, 1, 0)
    expect(apply(m, 0, 0)).toEqual([250, 410]) // bottom-left of the form → below and left of the centre
    expect(apply(m, 100, 20)).toEqual([350, 390]) // top-right
  })

  it('turns counter-clockwise as seen (y down) and scales', () => {
    const m = drawMatrix(0, 0, 100, 0, 2, 90)
    // The form's left end (u = 0) goes down, its right end up: the text reads upwards.
    expect(apply(m, 0, 0)).toEqual([0, 100])
    expect(apply(m, 100, 0)).toEqual([0, -100])
  })

  it('anchors the turned box inside the margins, then offsets it', () => {
    const page = { width: 600, height: 800 }
    expect(anchorCentre(page, 100, 20, 1, 0, 'center', [0, 0])).toEqual([300, 400])
    expect(anchorCentre(page, 100, 20, 1, 0, 'top-left', [0, 0])).toEqual([86, 46])
    expect(anchorCentre(page, 100, 20, 1, 0, 'bottom-right', [10, -5])).toEqual([524, 749])
    // Turned 90°: the box is 20 wide and 100 high.
    expect(anchorCentre(page, 100, 20, 1, 90, 'top-left', [0, 0]).map((v) => Math.round(v))).toEqual([46, 86])
  })
})
