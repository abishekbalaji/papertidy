import { describe, expect, it } from 'vitest'
import type { AnnotInfo } from '../../../src/shared/engine-types'
import {
  annotationsInBox,
  hitAnnotation,
  hitsAnnotation,
  insidePolygon,
  segmentDistance
} from '../../../src/shared/annotations/annot-geometry'

const base: AnnotInfo = {
  id: 1,
  page: 0,
  type: 'Square',
  rect: [100, 100, 200, 200],
  color: [1, 0, 0],
  interiorColor: [],
  opacity: 1,
  borderWidth: 2,
  borderStyle: 'Solid',
  author: '',
  contents: '',
  created: null,
  modified: null,
  icon: '',
  inReplyTo: null,
  replyType: null,
  state: null,
  name: '',
  flags: 0,
  hidden: false,
  locked: false,
  editable: true,
  deletable: true,
  movable: true,
  resizable: true,
  hasPopup: false
}
const a = (over: Partial<AnnotInfo>): AnnotInfo => ({ ...base, ...over })

describe('annotation hit-testing (page space)', () => {
  it('geometry helpers', () => {
    expect(segmentDistance([5, 5], [0, 0], [10, 0])).toBe(5)
    expect(segmentDistance([-3, 4], [0, 0], [10, 0])).toBe(5)
    const tri = [
      [0, 0],
      [10, 0],
      [0, 10]
    ] as const
    expect(insidePolygon([2, 2], tri)).toBe(true)
    expect(insidePolygon([8, 8], tri)).toBe(false)
  })

  it('an unfilled rectangle is hit near its border, not in the middle; a filled one anywhere inside', () => {
    expect(hitsAnnotation(a({}), [101, 150], 3)).toBe(true)
    expect(hitsAnnotation(a({}), [150, 150], 3)).toBe(false)
    expect(hitsAnnotation(a({ interiorColor: [1, 1, 0] }), [150, 150], 3)).toBe(true)
    expect(hitsAnnotation(a({}), [250, 150], 3)).toBe(false)
  })

  it('ellipse: outline when empty, inside when filled', () => {
    const c = a({ type: 'Circle' })
    expect(hitsAnnotation(c, [100.5, 150], 3)).toBe(true)
    expect(hitsAnnotation(c, [150, 150], 3)).toBe(false)
    // The rect's corner is outside the ellipse.
    expect(hitsAnnotation(c, [102, 102], 3)).toBe(false)
    expect(hitsAnnotation(a({ type: 'Circle', interiorColor: [0, 0, 1] }), [150, 150], 3)).toBe(true)
  })

  it('ink and lines are hit near the stroke', () => {
    const ink = a({
      type: 'Ink',
      rect: [0, 0, 100, 100],
      ink: [
        [
          [0, 0],
          [100, 100]
        ]
      ]
    })
    expect(hitsAnnotation(ink, [50, 52], 3)).toBe(true)
    expect(hitsAnnotation(ink, [50, 70], 3)).toBe(false)
    const line = a({
      type: 'Line',
      rect: [0, 0, 100, 10],
      line: [
        [0, 5],
        [100, 5]
      ]
    })
    expect(hitsAnnotation(line, [60, 6], 3)).toBe(true)
    expect(hitsAnnotation(line, [60, 9.5], 3)).toBe(false)
  })

  it('text markup is hit inside its quads', () => {
    const hl = a({
      type: 'Highlight',
      rect: [100, 100, 300, 140],
      quads: [
        [100, 100, 200, 100, 100, 115, 200, 115],
        [100, 125, 300, 125, 100, 140, 300, 140]
      ]
    })
    expect(hitsAnnotation(hl, [150, 108], 1)).toBe(true)
    expect(hitsAnnotation(hl, [250, 130], 1)).toBe(true)
    expect(hitsAnnotation(hl, [250, 108], 1)).toBe(false)
  })

  it('notes, stamps and unknown types: the box; hidden ones and replies never', () => {
    expect(hitsAnnotation(a({ type: 'Stamp' }), [150, 150], 3)).toBe(true)
    expect(hitsAnnotation(a({ type: 'FileAttachment' }), [150, 150], 3)).toBe(true)
    expect(hitsAnnotation(a({ type: 'Text', hidden: true }), [150, 150], 3)).toBe(false)
    expect(hitsAnnotation(a({ type: 'Text', inReplyTo: 7, replyType: 'R' }), [150, 150], 3)).toBe(false)
  })

  it('the topmost (last) annotation wins', () => {
    const under = a({ id: 1, type: 'Stamp' })
    const over = a({ id: 2, type: 'Stamp' })
    expect(hitAnnotation([under, over], [150, 150], 3)?.id).toBe(2)
    expect(hitAnnotation([under, over], [500, 500], 3)).toBeNull()
  })
})

describe('annotationsInBox (M21 marquee)', () => {
  const a = (id: number, rect: [number, number, number, number], extra: Partial<AnnotInfo> = {}): AnnotInfo =>
    ({ id, type: 'Square', rect, inReplyTo: null, ...extra }) as AnnotInfo
  const annots = [
    a(1, [10, 10, 50, 50]),
    a(2, [100, 100, 150, 150]),
    a(3, [45, 45, 60, 60]),
    a(4, [20, 20, 30, 30], { type: 'Popup' }),
    a(5, [20, 20, 30, 30], { type: 'Text', inReplyTo: 1 })
  ]
  it('picks what the box touches, corners in any order; not pop-ups or replies', () => {
    expect(annotationsInBox(annots, [0, 0], [48, 48])).toEqual([1, 3])
    expect(annotationsInBox(annots, [48, 48], [0, 0])).toEqual([1, 3])
    expect(annotationsInBox(annots, [200, 200], [300, 300])).toEqual([])
    expect(annotationsInBox(annots, [0, 0], [500, 500])).toEqual([1, 2, 3])
  })
})
