import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult, TextLine } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/load-mupdf'
import { quadBounds, type Quad } from '../../src/shared/geometry'
import { findMatches, joinLines, selectionText } from '../../src/shared/text'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
let engine: Engine
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  engine = new Engine(mupdf)
  for (const name of ['textFeatures', 'pages1500', 'nonLatinGenerated']) {
    const r = engine.open(name, fixture(name).bytes())
    if (!r.ok) throw new Error(r.error.code)
  }
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

const lines = (doc: string, page: number): readonly TextLine[] => expectOk(engine.pageText(doc, page)).lines

function quadOf(line: TextLine, i: number): Quad {
  const q = line.quads.slice(i * 8, i * 8 + 8)
  return [q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[3] ?? 0, q[4] ?? 0, q[5] ?? 0, q[6] ?? 0, q[7] ?? 0]
}

describe('pageText', () => {
  it('has one quad per UTF-16 code unit', () => {
    for (const doc of ['textFeatures', 'nonLatinGenerated']) {
      for (const l of lines(doc, 0)) expect(l.quads.length).toBe(l.text.length * 8)
    }
  })

  it('expands ligatures; MuPDF splits the ligature glyph box between the letters', () => {
    const l = lines('textFeatures', 0)
    expect(l.map((x) => x.text.trimEnd())).toEqual([
      'The first offline exam-',
      'ple of a hyphen-',
      'ated sentence.',
      'Twenty-',
      'Five stays capitalised.'
    ])
    const first = l[0]
    if (!first) throw new Error()
    const f = first.text.indexOf('first')
    // "f" and "i" come from one ﬁ glyph: side by side, touching, no overlap.
    const fq = quadBounds(quadOf(first, f))
    const iq = quadBounds(quadOf(first, f + 1))
    expect(iq[0]).toBeCloseTo(fq[2], 1)
    expect(fq[2] - fq[0]).toBeGreaterThan(0)
  })

  it('reads two columns column by column', () => {
    const texts = lines('textFeatures', 1).map((l) => l.text.trim())
    expect(texts).toEqual(fixture('textFeatures').expect?.['columnOrder'])
    const blocks = new Set(lines('textFeatures', 1).map((l) => l.block))
    expect(blocks.size).toBeGreaterThanOrEqual(2)
  })

  it('rotated text: quads follow the glyphs (tall, narrow run)', () => {
    const rotated = lines('textFeatures', 2).find((l) => l.text.includes('Rotated'))
    if (!rotated) throw new Error('rotated line missing')
    const all = rotated.text.split('').map((_, i) => quadBounds(quadOf(rotated, i)))
    const xs = all.flatMap((b) => [b[0], b[2]])
    const ys = all.flatMap((b) => [b[1], b[3]])
    // A vertical run: much taller than wide.
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(3 * (Math.max(...xs) - Math.min(...xs)))
  })

  it('/Rotate 90 page: quads are in rotated page space (landscape bounds)', () => {
    const l = lines('textFeatures', 3)
    expect(l.map((x) => x.text.trim())).toEqual(['Rotate 90 page text'])
    const line = l[0]
    if (!line) throw new Error()
    for (let i = 0; i < line.text.length; i++) {
      const [bx0, by0, bx1, by1] = quadBounds(quadOf(line, i))
      expect(bx0 >= 0 && by0 >= 0 && bx1 <= 792 && by1 <= 612).toBe(true)
    }
  })

  it('image-only pages have no text', () => {
    expect(lines('textFeatures', 4)).toEqual([])
  })

  it('non-Latin text comes through intact', () => {
    expect(lines('nonLatinGenerated', 0).map((l) => l.text.trim())).toEqual([
      'Привет, мир — Cyrillic',
      'Γειά σου κόσμε — Greek',
      'Zażółć gęślą jaźń — Polish'
    ])
  })

  it('caches pages; validates arguments', () => {
    const t0 = performance.now()
    lines('pages1500', 700)
    const cold = performance.now() - t0
    const t1 = performance.now()
    lines('pages1500', 700)
    const warm = performance.now() - t1
    expect(warm).toBeLessThan(Math.max(1, cold))
    expect(engine.pageText('pages1500', 1500)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_PAGE' } })
    expect(engine.pageText('nope', 0)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_DOCUMENT' } })
  })
})

describe('copy text from real pages (engine text model + shared join rules)', () => {
  const all = (doc: string, page: number) => {
    const l = lines(doc, page)
    const last = l.length - 1
    return selectionText(
      [{ page, lines: l }],
      { page, line: 0, char: 0 },
      { page, line: last, char: Infinity }
    )
  }

  it('page with ligatures and hyphens copies as the fixture expects', () => {
    expect(all('textFeatures', 0)).toBe(fixture('textFeatures').expect?.['copyPage0'])
  })

  it('two columns copy column by column', () => {
    expect(all('textFeatures', 1).split('\n')).toEqual(fixture('textFeatures').expect?.['columnOrder'])
  })

  it('rotated text and non-Latin text copy intact', () => {
    expect(all('textFeatures', 2)).toContain('Rotated text sample')
    expect(all('nonLatinGenerated', 0)).toBe(
      'Привет, мир — Cyrillic\nΓειά σου κόσμε — Greek\nZażółć gęślą jaźń — Polish'
    )
  })

  it('finds words on real pages', () => {
    const j = joinLines(lines('textFeatures', 0))
    expect(findMatches(j.text, 'hyphenated', { wholeWord: true })).toHaveLength(1)
    expect(findMatches(j.text, 'OFFLINE')).toHaveLength(1)
  })
})
