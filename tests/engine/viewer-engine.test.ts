import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult, LinkTarget } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/load-mupdf'
import { fixture } from '../support/fixtures'

// Engine calls the M1 viewer relies on: page sizes, links, outline, tiles.

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

function opened(name: string): Engine {
  const engine = new Engine(mupdf)
  expectOk(engine.open(name, fixture(name).bytes()))
  return engine
}

describe('pageSizes', () => {
  it('returns every page size, with /Rotate and CropBox applied', () => {
    const sizes = expectOk(opened('rotatedCropped').pageSizes('rotatedCropped'))
    expect(sizes).toEqual([
      { width: 612, height: 792 },
      { width: 792, height: 612 },
      { width: 612, height: 792 },
      { width: 792, height: 612 },
      { width: 512, height: 712 },
      { width: 612, height: 792 },
      { width: 720, height: 540 }
    ])
  })

  it('is fast enough to call at open for 1500 pages', () => {
    const engine = opened('pages1500')
    const t0 = performance.now()
    expect(expectOk(engine.pageSizes('pages1500'))).toHaveLength(1500)
    expect(performance.now() - t0).toBeLessThan(500)
  })
})

describe('pageLinks', () => {
  it('resolves internal, external, broken and rotated-page links', () => {
    const f = fixture('links')
    const labels = f.expect?.['labels'] as Record<string, string>
    const targets = f.expect?.['targets'] as Record<string, Partial<LinkTarget>>
    const engine = opened('links')
    const page0 = expectOk(engine.pageLinks('links', 0))
    const doc = mupdf.Document.openDocument(f.bytes(), 'application/pdf')

    // Match each link to the label underneath it.
    const textAt = (page: number, rect: readonly number[]): string => {
      const st = doc.loadPage(page).toStructuredText('')
      return st
        .copy(
          [rect[0] ?? 0, ((rect[1] ?? 0) + (rect[3] ?? 0)) / 2],
          [rect[2] ?? 0, ((rect[1] ?? 0) + (rect[3] ?? 0)) / 2]
        )
        .trim()
    }
    const byLabel = new Map(page0.map((l) => [textAt(0, l.rect), l.target]))
    for (const key of ['fit', 'xyz', 'web', 'mail', 'broken'] as const) {
      expect(byLabel.get(labels[key] ?? ''), key).toMatchObject(targets[key] ?? {})
    }
    // The JavaScript link must never come out as something we'd open or follow.
    const script = byLabel.get(labels['script'] ?? '')
    if (script)
      expect(script.kind === 'page' || (script.kind === 'uri' && /^(https?|mailto):/i.test(script.uri))).toBe(
        false
      )

    const rotated = expectOk(engine.pageLinks('links', 3))
    expect(rotated).toHaveLength(1)
    expect(rotated[0]?.target).toMatchObject(targets['back'] ?? {})
    // On the /Rotate 90 page the link rect is in rotated page space (landscape).
    const [x0, y0, x1, y1] = rotated[0]?.rect ?? [0, 0, 0, 0]
    expect(x0 >= 0 && y0 >= 0 && x1 <= 792 && y1 <= 612).toBe(true)
    expect(textAt(3, rotated[0]?.rect ?? [])).toBe(labels['back'])
  })

  it('XYZ targets point at the heading on the target page', () => {
    const engine = opened('links')
    const xyz = expectOk(engine.pageLinks('links', 0)).find(
      (l) => l.target.kind === 'page' && l.target.y !== null
    )
    if (xyz?.target.kind !== 'page') throw new Error('no XYZ link')
    const doc = mupdf.Document.openDocument(fixture('links').bytes(), 'application/pdf')
    const heading = doc.loadPage(xyz.target.page).search('Heading on page 2', '')[0]?.[0]
    if (!heading || xyz.target.y === null) throw new Error('heading not found')
    // Target y (page space, y down) sits just above the heading's top edge.
    expect(heading[1]).toBeGreaterThan(xyz.target.y)
    expect(heading[1] - xyz.target.y).toBeLessThan(40)
  })

  it('returns no links for pages without any', () => {
    expect(expectOk(opened('simple').pageLinks('simple', 0))).toEqual([])
  })
})

describe('outline', () => {
  it('returns the tree with page targets', () => {
    const tree = expectOk(opened('outline').outline('outline'))
    expect(tree.map((n) => n.title)).toEqual(['Part One', 'Part Two'])
    expect(tree[0]?.target).toMatchObject({ kind: 'page', page: 0 })
    expect(tree[0]?.children.map((c) => [c.title, c.target?.kind === 'page' ? c.target.page : -1])).toEqual([
      ['Chapter 2', 1],
      ['Chapter 3', 2]
    ])
    expect(tree[1]?.children).toEqual([])
  })

  it('is empty for documents without one', () => {
    expect(expectOk(opened('simple').outline('simple'))).toEqual([])
  })
})

describe('tile rendering', () => {
  it('a clipped render equals the same region of the full render', () => {
    const engine = opened('vectorHeavy')
    const full = expectOk(engine.renderPage('vectorHeavy', 0, 1, 90))
    const clip = [100, 150, 356, 406] as const
    const tile = expectOk(engine.renderPage('vectorHeavy', 0, 1, 90, clip))
    expect([tile.width, tile.height]).toEqual([256, 256])
    // MuPDF's anti-aliasing varies slightly with the pixmap bounds: ~1 % of
    // pixels differ by a few levels (measured max 21/255). Alignment is exact:
    // a misplaced tile would differ on most pixels of this dense page.
    let maxDiff = 0
    let differing = 0
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const t = (y * 256 + x) * 4
        const f = ((y + clip[1]) * full.width + (x + clip[0])) * 4
        let d = 0
        for (let c = 0; c < 3; c++)
          d = Math.max(d, Math.abs((tile.pixels[t + c] ?? 0) - (full.pixels[f + c] ?? 0)))
        if (d > 0) differing++
        maxDiff = Math.max(maxDiff, d)
      }
    }
    expect(differing / (256 * 256)).toBeLessThan(0.03)
    expect(maxDiff).toBeLessThanOrEqual(40)
  })

  it('clips are bounded by the page', () => {
    const engine = opened('simple')
    const tile = expectOk(engine.renderPage('simple', 0, 1, 0, [500, 700, 900, 1000]))
    expect([tile.width, tile.height]).toEqual([112, 92])
  })

  it('a tile at very high zoom is allowed when the full page would be too large', () => {
    const engine = opened('simple')
    expect(engine.renderPage('simple', 0, 16, 0)).toMatchObject({
      ok: false,
      error: { code: 'RENDER_TOO_LARGE' }
    })
    expect(expectOk(engine.renderPage('simple', 0, 16, 0, [0, 0, 1024, 1024])).width).toBe(1024)
  })
})
