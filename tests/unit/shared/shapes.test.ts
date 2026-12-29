import { describe, expect, it } from 'vitest'
import {
  closesPolygon,
  dedupeVertices,
  dragBox,
  snap45,
  tooSmall
} from '../../../src/shared/annotations/shapes'

describe('shape drawing helpers', () => {
  it('dragBox normalises any drag direction; square keeps the longer side', () => {
    expect(dragBox([100, 100], [50, 160])).toEqual([50, 100, 100, 160])
    expect(dragBox([100, 100], [130, 160], true)).toEqual([100, 100, 160, 160])
    expect(dragBox([100, 100], [40, 80], true)).toEqual([40, 40, 100, 100])
  })

  it('snap45 keeps the length and snaps the angle', () => {
    const h = snap45([0, 0], [10, 1])
    expect(h[0]).toBeCloseTo(Math.hypot(10, 1), 5)
    expect(h[1]).toBe(0)
    const d = snap45([0, 0], [10, 9])
    expect(d[0]).toBeCloseTo(d[1], 5)
    expect(snap45([5, 5], [5, 5])).toEqual([5, 5])
  })

  it('tooSmall tells a click from a drag', () => {
    expect(tooSmall([0, 0, 2, 1], 4)).toBe(true)
    expect(tooSmall([0, 0, 2, 30], 4)).toBe(false)
  })

  it('polygons close on the first vertex once there are three', () => {
    const v = [
      [0, 0],
      [100, 0],
      [100, 100]
    ] as const
    expect(closesPolygon(v, [2, 2], 5)).toBe(true)
    expect(closesPolygon(v.slice(0, 2), [2, 2], 5)).toBe(false)
    expect(closesPolygon(v, [50, 50], 5)).toBe(false)
    expect(
      dedupeVertices(
        [
          [0, 0],
          [0, 0.1],
          [10, 0]
        ],
        1
      )
    ).toEqual([
      [0, 0],
      [10, 0]
    ])
  })
})
