import { describe, expect, it } from 'vitest'
import { shapeSpec } from '../../../src/renderer/src/viewer/core/shape-spec'

const style = { author: 'A', color: [1, 0, 0], width: 2, fill: [0, 0, 1], opacity: 1 }

describe('shapeSpec', () => {
  it('rect and ellipse from a drag, with Shift making them square; tiny drags draw nothing', () => {
    expect(shapeSpec('rect', [[10, 10]], [60, 40], false, style)).toMatchObject({
      type: 'Square',
      rect: [10, 10, 60, 40],
      interiorColor: [0, 0, 1],
      borderWidth: 2
    })
    expect(shapeSpec('ellipse', [[10, 10]], [60, 40], true, style)).toMatchObject({
      type: 'Circle',
      rect: [10, 10, 60, 60]
    })
    expect(shapeSpec('rect', [[10, 10]], [11, 12], false, style)).toBeNull()
  })

  it('line and arrow; Shift snaps to 45°', () => {
    expect(shapeSpec('arrow', [[0, 0]], [100, 3], true, style)).toMatchObject({
      type: 'Line',
      lineEndings: { start: 'None', end: 'OpenArrow' }
    })
    const s = shapeSpec('line', [[0, 0]], [100, 3], true, style)
    expect(s && 'line' in s ? s.line[1][1] : null).toBe(0)
    expect(shapeSpec('line', [[0, 0]], [1, 1], false, style)).toBeNull()
  })

  it('polyline needs two points, polygon three; double-click duplicates are dropped; only polygons fill', () => {
    expect(shapeSpec('polyline', [[0, 0]], null, false, style)).toBeNull()
    const pl = shapeSpec(
      'polyline',
      [
        [0, 0],
        [50, 50],
        [50, 50.5]
      ],
      null,
      false,
      style
    )
    expect(pl).toMatchObject({ type: 'PolyLine', interiorColor: [] })
    expect(pl && 'vertices' in pl ? pl.vertices : []).toHaveLength(2)
    expect(
      shapeSpec(
        'polygon',
        [
          [0, 0],
          [50, 50]
        ],
        null,
        false,
        style
      )
    ).toBeNull()
    expect(
      shapeSpec(
        'polygon',
        [
          [0, 0],
          [50, 50],
          [0, 50]
        ],
        null,
        false,
        style
      )
    ).toMatchObject({
      type: 'Polygon',
      interiorColor: [0, 0, 1]
    })
  })
})
