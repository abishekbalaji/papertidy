import { describe, expect, it } from 'vitest'
import {
  PRIORITY,
  TILE_SIZE,
  lowResScale,
  needsTiles,
  planJobs,
  renderScale,
  visibleTiles
} from '../../../src/renderer/src/viewer/core/jobs'
import { DEFAULT_LAYOUT, computeLayout } from '../../../src/renderer/src/viewer/core/layout'

const LETTER = { width: 612, height: 792 }
const vp = { width: 1000, height: 800 }

describe('scales', () => {
  it('render scale is zoom × 4/3 × dpr', () => {
    expect(renderScale(1, 1.5)).toBeCloseTo(2)
    expect(lowResScale(2)).toBe(0.5)
    expect(lowResScale(0.3)).toBe(0.25)
    expect(lowResScale(0.2)).toBe(0.2)
  })
})

describe('tiles', () => {
  it('only pages over 16 MP are tiled', () => {
    const l1 = computeLayout([LETTER], { ...DEFAULT_LAYOUT, zoom: 2 })
    const l8 = computeLayout([LETTER], { ...DEFAULT_LAYOUT, zoom: 8 })
    expect(needsTiles(l1.pages[0] ?? { index: 0, x: 0, y: 0, width: 0, height: 0 }, 1)).toBe(false)
    expect(needsTiles(l8.pages[0] ?? { index: 0, x: 0, y: 0, width: 0, height: 0 }, 1)).toBe(true)
  })

  it('covers exactly the visible part of the page, aligned to the tile grid', () => {
    const l = computeLayout([LETTER], { ...DEFAULT_LAYOUT, zoom: 8 })
    const box = l.pages[0]
    if (!box) throw new Error()
    const scroll = { left: box.x + 1500, top: box.y + 2500 }
    const tiles = visibleTiles(box, scroll, vp, 1)
    expect(tiles.every(([x0, y0]) => x0 % TILE_SIZE === 0 && y0 % TILE_SIZE === 0)).toBe(true)
    const minX = Math.min(...tiles.map((t) => t[0]))
    const maxX = Math.max(...tiles.map((t) => t[2]))
    const minY = Math.min(...tiles.map((t) => t[1]))
    const maxY = Math.max(...tiles.map((t) => t[3]))
    expect(minX).toBeLessThanOrEqual(1500)
    expect(maxX).toBeGreaterThanOrEqual(2500)
    expect(minY).toBeLessThanOrEqual(2500)
    expect(maxY).toBeGreaterThanOrEqual(3300)
    expect(tiles.length).toBeLessThanOrEqual(6)
  })

  it('returns nothing for an off-screen page', () => {
    const l = computeLayout([LETTER], { ...DEFAULT_LAYOUT, zoom: 8 })
    const box = l.pages[0]
    if (!box) throw new Error()
    expect(visibleTiles(box, { left: 0, top: box.y + box.height + 10 }, vp, 1)).toEqual([])
  })
})

describe('planJobs', () => {
  const layout = computeLayout(
    Array.from({ length: 10 }, () => LETTER),
    { ...DEFAULT_LAYOUT, zoom: 1 }
  )
  const common = {
    docId: 'd',
    versionOf: (p: number) => (p === 1 ? 7 : 1),
    layout,
    scroll: { left: 0, top: 0 },
    viewport: vp,
    dpr: 2
  }

  it('visible pages with nothing cached get a low-res pass first, then sharp; prefetch last', () => {
    const jobs = planJobs({ ...common, visible: [0, 1], prefetch: [2], hasAnyBitmap: () => false })
    expect(jobs.map((j) => [j.page, j.priority, j.scale.toFixed(3)])).toEqual([
      [0, PRIORITY.visibleLowRes, '0.667'],
      [0, PRIORITY.visibleSharp, '2.667'],
      [1, PRIORITY.visibleLowRes, '0.667'],
      [1, PRIORITY.visibleSharp, '2.667'],
      [2, PRIORITY.prefetch, '2.667']
    ])
  })

  it('each job carries its page content version (pages change independently, M4)', () => {
    const jobs = planJobs({ ...common, visible: [0, 1], prefetch: [2], hasAnyBitmap: () => false })
    expect(jobs.map((j) => [j.page, j.version])).toEqual([
      [0, 1],
      [0, 1],
      [1, 7],
      [1, 7],
      [2, 1]
    ])
  })

  it('skips the low-res pass when any bitmap of the page is cached', () => {
    const jobs = planJobs({ ...common, visible: [0], prefetch: [], hasAnyBitmap: () => true })
    expect(jobs.map((j) => j.priority)).toEqual([PRIORITY.visibleSharp])
  })

  it('tiles visible pages at high zoom, with a whole-page base underneath', () => {
    const big = computeLayout([LETTER, LETTER], { ...DEFAULT_LAYOUT, zoom: 8 })
    const box = big.pages[0]
    if (!box) throw new Error()
    const jobs = planJobs({
      ...common,
      layout: big,
      dpr: 1,
      scroll: { left: box.x, top: box.y },
      visible: [0],
      prefetch: [1],
      hasAnyBitmap: () => true
    })
    const base = jobs.filter((j) => !j.tile)
    const tiles = jobs.filter((j) => j.tile)
    expect(base).toHaveLength(1)
    expect(base[0]?.scale).toBeLessThan(renderScale(8, 1))
    expect(base[0]?.scale ?? 0).toBeGreaterThan(0)
    // The base layer is a whole Letter page safely under the tile threshold.
    const baseScale = base[0]?.scale ?? 0
    expect(612 * baseScale * 792 * baseScale).toBeLessThanOrEqual(16_000_000 / 4 + 1)
    expect(612 * baseScale * 792 * baseScale).toBeGreaterThan(1_000_000)
    expect(tiles.length).toBeGreaterThan(0)
    // Tiled pages are not prefetched.
    expect(jobs.some((j) => j.page === 1)).toBe(false)
  })
})
