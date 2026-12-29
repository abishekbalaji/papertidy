import { describe, expect, it } from 'vitest'
import { clampMove, handlePoint, mapPoint, resizeBox } from '../../../src/shared/annotations/annot-transform'

const box = [100, 100, 200, 150] as const

describe('annotation transforms', () => {
  it('handles sit on the corners and edge midpoints', () => {
    expect(handlePoint(box, 'nw')).toEqual([100, 100])
    expect(handlePoint(box, 'e')).toEqual([200, 125])
    expect(handlePoint(box, 's')).toEqual([150, 150])
  })

  it('a handle moves its sides only; the box never inverts or shrinks below the minimum', () => {
    expect(resizeBox(box, 'se', [260, 190], false, 4)).toEqual([100, 100, 260, 190])
    expect(resizeBox(box, 'w', [50, 999], false, 4)).toEqual([50, 100, 200, 150])
    expect(resizeBox(box, 'n', [0, 400], false, 4)).toEqual([100, 146, 200, 150])
  })

  it('with keepAspect a corner keeps the proportions (2:1 here)', () => {
    const r = resizeBox(box, 'se', [300, 160], true, 4)
    expect((r[2] - r[0]) / (r[3] - r[1])).toBeCloseTo(2, 6)
    expect(r[0]).toBe(100)
    expect(r[1]).toBe(100)
    const nw = resizeBox(box, 'nw', [0, 90], true, 4)
    expect(nw[2]).toBe(200)
    expect(nw[3]).toBe(150)
    expect((nw[2] - nw[0]) / (nw[3] - nw[1])).toBeCloseTo(2, 6)
  })

  it('mapPoint scales points with their bounds', () => {
    expect(mapPoint([150, 125], box, [0, 0, 200, 100])).toEqual([100, 50])
    expect(mapPoint([5, 5], [5, 5, 5, 5], [10, 10, 10, 10])).toEqual([10, 10])
  })

  it('clampMove keeps moved boxes on the page', () => {
    const page = { width: 612, height: 792 }
    expect(clampMove([box], -500, 0, page)).toEqual([-100, 0])
    expect(clampMove([box], 1000, 1000, page)).toEqual([412, 642])
    expect(clampMove([box], 10, -20, page)).toEqual([10, -20])
  })
})
