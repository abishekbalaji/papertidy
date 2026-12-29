import { describe, expect, it } from 'vitest'
import type { PageSize } from '../../../src/shared/engine-types'
import {
  CSS_PX_PER_PT,
  DEFAULT_LAYOUT,
  ZOOM_MAX,
  ZOOM_MIN,
  anchoredScroll,
  computeLayout,
  currentPage,
  fitZoom,
  groupRows,
  nextZoomStep,
  scrollToPagePoint,
  singleRowLayout,
  visiblePages,
  type LayoutOptions
} from '../../../src/renderer/src/viewer/core/layout'
import { slack } from '../../support/timing'

const LETTER: PageSize = { width: 612, height: 792 }
const letters = (n: number): PageSize[] => Array.from({ length: n }, () => LETTER)
const opts = (o: Partial<LayoutOptions> = {}): LayoutOptions => ({ ...DEFAULT_LAYOUT, ...o })

describe('groupRows', () => {
  it('one page per row except in spread mode', () => {
    expect(groupRows(3, 'continuous', true)).toEqual([[0], [1], [2]])
    expect(groupRows(3, 'single', true)).toEqual([[0], [1], [2]])
  })
  it('spreads pair pages, with an optional lone cover', () => {
    expect(groupRows(5, 'spread', false)).toEqual([[0, 1], [2, 3], [4]])
    expect(groupRows(5, 'spread', true)).toEqual([[0], [1, 2], [3, 4]])
    expect(groupRows(0, 'spread', true)).toEqual([])
  })
})

describe('computeLayout', () => {
  it('100 % zoom is physical size (Letter = 816 CSS px wide)', () => {
    const l = computeLayout(letters(1), opts())
    expect(l.pages[0]?.width).toBeCloseTo(816)
    expect(l.pages[0]?.height).toBeCloseTo(1056)
    expect(CSS_PX_PER_PT).toBeCloseTo(4 / 3)
  })

  it('stacks pages with gaps and margins, centred horizontally', () => {
    const sizes = [LETTER, { width: 1191, height: 842 }, LETTER]
    const l = computeLayout(sizes, opts({ zoom: 0.75 }))
    const [a, b, c] = l.pages
    if (!a || !b || !c) throw new Error()
    expect(a.y).toBe(16)
    expect(b.y).toBeCloseTo(a.y + a.height + 12)
    expect(c.y).toBeCloseTo(b.y + b.height + 12)
    // Widest page touches the margins; narrower ones are centred.
    expect(b.x).toBeCloseTo(16)
    expect(a.x + a.width / 2).toBeCloseTo(l.width / 2)
    expect(l.height).toBeCloseTo(c.y + c.height + 16)
  })

  it('applies view rotation to page boxes', () => {
    const l = computeLayout(letters(1), opts({ rotation: 90 }))
    expect([l.pages[0]?.width, l.pages[0]?.height].map((v) => Math.round(v ?? 0))).toEqual([1056, 816])
  })

  it('spread with cover puts page 1 alone on the right', () => {
    const l = computeLayout(letters(3), opts({ mode: 'spread', coverPage: true }))
    const [p0, p1, p2] = l.pages
    if (!p0 || !p1 || !p2) throw new Error()
    expect(p0.x).toBeCloseTo(p2.x) // cover aligns with right-hand pages
    expect(p1.y).toBe(p2.y)
    expect(p2.x).toBeCloseTo(p1.x + p1.width + 12)
    expect(l.rowOfPage).toEqual([0, 1, 1])
  })

  it('vertically centres mixed heights within a spread row', () => {
    const l = computeLayout([LETTER, { width: 612, height: 396 }], opts({ mode: 'spread', coverPage: false }))
    const [a, b] = l.pages
    if (!a || !b) throw new Error()
    expect(b.y + b.height / 2).toBeCloseTo(a.y + a.height / 2)
  })

  it('lays out 1500 pages quickly', () => {
    const t = performance.now()
    computeLayout(letters(1500), opts())
    expect(performance.now() - t).toBeLessThan(50 * slack)
  })
})

describe('visiblePages and currentPage', () => {
  const l = computeLayout(letters(100), opts())
  const pageH = 1056 + 12

  it('returns the pages intersecting the viewport (+ overscan)', () => {
    expect(visiblePages(l, 0, 800)).toEqual([0])
    expect(visiblePages(l, 16 + pageH * 10 - 100, 800)).toEqual([9, 10])
    expect(visiblePages(l, 16 + pageH * 10, 800, 800)).toEqual([9, 10, 11])
    expect(visiblePages(l, l.height - 800, 800)).toEqual([99])
  })

  it('current page is the one crossing the viewport centre', () => {
    expect(currentPage(l, 0, 800)).toBe(0)
    expect(currentPage(l, 16 + pageH * 42 + 100, 800)).toBe(42)
    expect(currentPage(l, l.height - 800, 800)).toBe(99)
  })

  it('handles an empty document', () => {
    const empty = computeLayout([], opts())
    expect(visiblePages(empty, 0, 800)).toEqual([])
    expect(currentPage(empty, 0, 800)).toBe(0)
  })
})

describe('fitZoom', () => {
  const vp = { width: 1000, height: 700 }
  it('fit width fills the viewport minus margins', () => {
    const z = fitZoom('width', letters(3), opts(), vp, 0)
    expect(computeLayout(letters(3), opts({ zoom: z })).pages[0]?.width).toBeCloseTo(1000 - 32)
  })
  it('fit page fits the height when the page is tall', () => {
    const z = fitZoom('page', letters(3), opts(), vp, 0)
    expect(computeLayout(letters(3), opts({ zoom: z })).pages[0]?.height).toBeCloseTo(700 - 32)
  })
  it('fits a whole spread row', () => {
    const o = opts({ mode: 'spread', coverPage: false })
    const z = fitZoom('width', letters(4), o, vp, 2)
    const l = computeLayout(letters(4), { ...o, zoom: z })
    const [a, b] = [l.pages[2], l.pages[3]]
    expect((b?.x ?? 0) + (b?.width ?? 0) - (a?.x ?? 0)).toBeCloseTo(1000 - 32)
  })
  it('respects rotation and clamps', () => {
    const zr = fitZoom('width', letters(1), opts({ rotation: 90 }), vp, 0)
    expect(zr).toBeCloseTo((1000 - 32) / (792 * CSS_PX_PER_PT))
    expect(fitZoom('width', letters(1), opts(), { width: 1e7, height: 1e7 }, 0)).toBe(ZOOM_MAX)
    expect(fitZoom('page', letters(1), opts(), { width: 40, height: 40 }, 0)).toBe(ZOOM_MIN)
  })
})

describe('zoom steps', () => {
  it('steps through presets and clamps at the ends', () => {
    expect(nextZoomStep(1, 1)).toBe(1.25)
    expect(nextZoomStep(1, -1)).toBe(0.75)
    expect(nextZoomStep(1.1, 1)).toBe(1.25)
    expect(nextZoomStep(1.1, -1)).toBe(1)
    expect(nextZoomStep(16, 1)).toBe(16)
    expect(nextZoomStep(0.1, -1)).toBe(0.1)
  })
})

describe('anchoredScroll keeps the point under the cursor fixed', () => {
  const sizes = [LETTER, { width: 1191, height: 842 }, LETTER, { width: 300, height: 500 }]
  const cases: [Partial<LayoutOptions>, number, number][] = [
    [{}, 1, 2],
    [{}, 1, 0.5],
    [{ rotation: 90 }, 0.8, 3],
    [{ mode: 'spread', coverPage: true }, 1, 1.7],
    [{ mode: 'spread', coverPage: false }, 2, 0.4]
  ]
  for (const [o, from, to] of cases) {
    it(`${JSON.stringify(o)} ${from} → ${to}`, () => {
      const before = computeLayout(sizes, opts({ ...o, zoom: from }))
      const after = computeLayout(sizes, opts({ ...o, zoom: to }))
      for (const page of [0, 1, 2, 3]) {
        const box = before.pages[page]
        if (!box) throw new Error()
        // A point 30 % across and 60 % down the page, with the cursor at (300, 250).
        const anchor = { x: 300, y: 250 }
        const scroll = { left: box.x + box.width * 0.3 - anchor.x, top: box.y + box.height * 0.6 - anchor.y }
        const next = anchoredScroll(before, after, scroll, anchor)
        const nb = after.pages[page]
        if (!nb) throw new Error()
        expect((next.left + anchor.x - nb.x) / nb.width).toBeCloseTo(0.3, 9)
        expect((next.top + anchor.y - nb.y) / nb.height).toBeCloseTo(0.6, 9)
      }
    })
  }

  it('between pages, scales proportionally', () => {
    const before = computeLayout(letters(3), opts({ zoom: 1 }))
    const after = computeLayout(letters(3), opts({ zoom: 2 }))
    const gapY = (before.pages[0]?.y ?? 0) + (before.pages[0]?.height ?? 0) + 6
    const next = anchoredScroll(before, after, { left: 0, top: gapY - 100 }, { x: 5, y: 100 })
    const afterGap = (after.pages[0]?.y ?? 0) + (after.pages[0]?.height ?? 0)
    expect(next.top + 100).toBeGreaterThan(afterGap)
    expect(next.top + 100).toBeLessThan(after.pages[1]?.y ?? 0)
  })
})

describe('scrollToPagePoint', () => {
  const vp = { width: 900, height: 700 }
  it('scrolls to the top of a page', () => {
    const l = computeLayout(letters(10), opts())
    expect(scrollToPagePoint(l, 5, LETTER, null, vp).top).toBeCloseTo((l.pages[5]?.y ?? 0) - 6)
  })
  it('puts a page-space point (XYZ destination) at the top', () => {
    const l = computeLayout(letters(10), opts())
    const s = scrollToPagePoint(l, 3, LETTER, { x: 72, y: 300 }, vp)
    expect(s.top).toBeCloseTo((l.pages[3]?.y ?? 0) + 300 * CSS_PX_PER_PT)
  })
  it('handles a rotated view (page x runs vertically)', () => {
    const l = computeLayout(letters(10), opts({ rotation: 90 }))
    const s = scrollToPagePoint(l, 3, LETTER, { x: 100, y: null }, vp)
    expect(s.top).toBeCloseTo((l.pages[3]?.y ?? 0) + 100 * CSS_PX_PER_PT)
  })
  it('clamps to the content', () => {
    const l = computeLayout(letters(2), opts())
    expect(scrollToPagePoint(l, 1, LETTER, { x: 0, y: 790 }, vp).top).toBeCloseTo(l.height - vp.height)
  })
})

describe('singleRowLayout', () => {
  it('shows only the current row, at the top', () => {
    const full = computeLayout(letters(5), opts({ mode: 'spread', coverPage: true }))
    const single = singleRowLayout(full, 3)
    expect(visiblePages(single, 0, 5000)).toEqual([3, 4])
    expect(single.pages[3]?.y).toBe(16)
    expect(single.height).toBeCloseTo((full.rows[2]?.height ?? 0) + 32)
    expect(currentPage(single, 0, 800)).toBe(3)
  })
})
