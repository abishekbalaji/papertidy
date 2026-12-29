import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { compilePatterns, dedupeHits, findInLines } from '../../src/engine/redaction/patterns'
import { extractLines } from '../../src/engine/text/text'
import {
  DEFAULT_PRESETS,
  presetPattern,
  termPattern,
  type PatternHit
} from '../../src/shared/redaction/redact-patterns'
import { fixture } from '../support/fixtures'
import { openPdf } from '../spikes/helpers'
import { slack } from '../support/timing'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function docWith(lines: string[]): ReturnType<typeof openPdf> {
  const doc = new mupdf.PDFDocument()
  const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
  const ops = lines.map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${l}) Tj ET`).join('\n')
  doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, doc.addObject({ Font: { F1: font } }), ops))
  return doc
}

function search(doc: ReturnType<typeof openPdf>, specs: Parameters<typeof compilePatterns>[0]): PatternHit[] {
  const out: PatternHit[] = []
  const compiled = compilePatterns(specs)
  for (let i = 0; i < doc.countPages(); i++) findInLines(extractLines(doc.loadPage(i)), i, compiled, out)
  return dedupeHits(out)
}

describe('Search & Redact in the engine (M10)', () => {
  it('finds terms and presets with their place, context and a quad covering exactly the match', () => {
    const doc = docWith([
      'Contact: ada@example.com or call 020 7946 0958.',
      'Card 4111 1111 1111 1111 expires.'
    ])
    const hits = search(doc, [
      termPattern('contact', { caseSensitive: false, wholeWord: true, regex: false }),
      ...DEFAULT_PRESETS.filter((p) => ['email', 'phone', 'card'].includes(p.id)).map(presetPattern)
    ])
    expect(hits.map((h) => [h.pattern, h.text])).toEqual([
      [0, 'Contact'],
      [1, 'ada@example.com'],
      [2, '020 7946 0958'],
      [3, '4111 1111 1111 1111']
    ])
    const email = hits[1]
    expect(email?.before).toBe('Contact: ')
    expect(email?.after).toBe(' or call 020 7946 0958.')
    // The quad spans the email's characters only ("Contact: " before it, " or call" after).
    const q = email?.quads[0] ?? []
    expect(q[0]).toBeGreaterThan(110)
    expect(q[2] ?? 0).toBeLessThan(240)
    // Marks made from it remove exactly that text (MuPDF's search finds the same span).
    const [ref] = doc.loadPage(0).search('ada@example.com', null)
    expect(Math.abs((ref?.[0]?.[0] ?? 0) - (q[0] ?? 0))).toBeLessThan(1)
  })

  it('an invalid pattern is reported by its index', () => {
    expect(() =>
      compilePatterns([
        { source: 'ok', flags: 'u' },
        { source: '(', flags: 'u' }
      ])
    ).toThrow('BAD_PATTERN:1')
  })

  it(
    'S52: every preset over 500 pages, in reasonable time',
    () => {
      const doc = openPdf(mupdf, fixture('pages500').bytes())
      const t0 = performance.now()
      const hits = search(doc, DEFAULT_PRESETS.map(presetPattern))
      const ms = performance.now() - t0
      process.stdout.write(`SPIKE S52 presets over 500 pages: ${Math.round(ms)} ms, ${hits.length} hits\n`)
      expect(ms).toBeLessThan(25_000 * slack)
    },
    30_000 * slack
  )
})
