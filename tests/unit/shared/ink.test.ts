import { describe, expect, it } from 'vitest'
import type { Pt } from '../../../src/shared/annotations/annot-geometry'
import { eraseStrokes, simplify, smoothStroke } from '../../../src/shared/annotations/ink'

describe('ink smoothing', () => {
  it('simplify keeps corners and drops collinear points', () => {
    const pts: Pt[] = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [3, 5]
    ]
    expect(simplify(pts, 0.1)).toEqual([
      [0, 0],
      [3, 0],
      [3, 5]
    ])
  })

  it('a jittery line comes out straight-ish, with far fewer points, and the same ends', () => {
    const raw: Pt[] = []
    for (let x = 0; x <= 100; x += 0.5) raw.push([x, 50 + (Math.round(x * 2) % 2 === 0 ? 0.4 : -0.4)])
    const out = smoothStroke(raw)
    expect(out[0]).toEqual(raw[0])
    expect(out[out.length - 1]).toEqual(raw[raw.length - 1])
    expect(out.length).toBeLessThan(raw.length / 4)
    for (const p of out) expect(Math.abs(p[1] - 50)).toBeLessThan(0.45)
  })

  it('a curve keeps its shape (all points near the true circle)', () => {
    const raw: Pt[] = []
    for (let a = 0; a <= Math.PI; a += 0.02) raw.push([100 + 40 * Math.cos(a), 100 + 40 * Math.sin(a)])
    for (const p of smoothStroke(raw))
      expect(Math.abs(Math.hypot(p[0] - 100, p[1] - 100) - 40)).toBeLessThan(1.5)
  })
})

describe('ink eraser', () => {
  const line: Pt[] = [
    [0, 0],
    [100, 0]
  ]

  it('erasing across the middle splits a stroke in two', () => {
    const r = eraseStrokes(
      [line],
      [
        [50, -10],
        [50, 10]
      ],
      3
    )
    expect(r.changed).toBe(true)
    expect(r.strokes).toHaveLength(2)
    const [left, right] = r.strokes
    expect(Math.max(...(left ?? []).map((p) => p[0]))).toBeLessThan(48)
    expect(Math.min(...(right ?? []).map((p) => p[0]))).toBeGreaterThan(52)
  })

  it('erasing an end shortens it; erasing all of it removes it; others stay untouched', () => {
    const other: Pt[] = [
      [0, 50],
      [100, 50]
    ]
    const r = eraseStrokes(
      [line, other],
      [
        [95, -5],
        [105, 5]
      ],
      3
    )
    expect(r.strokes).toHaveLength(2)
    // The diagonal path crosses y = 0 at x = 100; within 3 pt of it means x > ~95.8 is gone.
    expect(Math.max(...(r.strokes[0] ?? []).map((p) => p[0]))).toBeLessThan(96)
    expect(r.strokes[1]).toEqual(other)
    const all = eraseStrokes(
      [line],
      [
        [0, 0],
        [100, 0]
      ],
      3
    )
    expect(all.strokes).toEqual([])
  })

  it('a path that misses changes nothing', () => {
    const r = eraseStrokes(
      [line],
      [
        [0, 40],
        [100, 40]
      ],
      3
    )
    expect(r).toEqual({ strokes: [line], changed: false })
  })
})
