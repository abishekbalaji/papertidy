import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations'
import { readPageContent } from '../../src/engine/content/page-content'
import { glyphOrigin, textShows } from '../../src/engine/content/text-state'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf } from './helpers'

// X1 spikes:
// S87 the text-state interpreter places glyphs where MuPDF's structured
//     text does: 99 % of glyphs within 0.5 pt, on every text fixture.

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

interface Char {
  readonly c: string
  readonly x: number
  readonly y: number
  used: boolean
}

function stextChars(page: Mupdf.PDFPage): Char[] {
  const out: Char[] = []
  page.toStructuredText('preserve-whitespace,inhibit-spaces').walk({
    onChar(c, origin) {
      out.push({ c, x: origin[0], y: origin[1], used: false })
    }
  })
  return out
}

/** Placed glyphs within 0.5 pt of an unused structured-text character, per page. */
function compare(name: string, maxPages = 20): { glyphs: number; matched: number; unplaced: number } {
  const doc = openPdf(mupdf, fixture(name).bytes())
  let glyphs = 0
  let matched = 0
  let unplaced = 0
  try {
    for (let p = 0; p < Math.min(doc.countPages(), maxPages); p++) {
      const page = doc.loadPage(p)
      const chars = stextChars(page)
      const tm = page.getTransform()
      const shows = textShows(doc, p, readPageContent(doc, p))
      for (const s of shows) {
        if (!s.placed) {
          unplaced++
          continue
        }
        for (const g of s.glyphs) {
          glyphs++
          const [x, y] = glyphOrigin(g, tm)
          let best: Char | null = null
          let bestD = 0.5
          for (const c of chars) {
            if (c.used) continue
            const d = Math.hypot(c.x - x, c.y - y)
            if (d <= bestD) {
              best = c
              bestD = d
            }
          }
          if (best) {
            best.used = true
            matched++
          }
        }
      }
      const left = chars.filter((c) => !c.used && c.c.trim() !== '')
      if (left.length > 0)
        log(
          'S87',
          name,
          `page ${p}: ${left.length} characters unmatched`,
          left
            .slice(0, 6)
            .map((c) => c.c)
            .join('')
        )
    }
  } finally {
    doc.destroy()
  }
  log('S87', name, { glyphs, matched, unplaced })
  return { glyphs, matched, unplaced }
}

describe('S87: the text-state interpreter matches structured text', () => {
  const corpus = [
    'textEditStandard',
    'textEditEmbedded',
    'textEditMixed',
    'textEditOverlap',
    'simple',
    'textFeatures',
    'nonLatinGenerated',
    'properties',
    'exportStructure',
    'secrets',
    'pages500'
  ]
  it.each(corpus)('%s: 99 %% of glyphs within 0.5 pt', (name) => {
    const r = compare(name)
    expect(r.glyphs).toBeGreaterThan(0)
    expect(r.matched / r.glyphs).toBeGreaterThanOrEqual(0.99)
  })

  it('reads what each fixture line was drawn with', () => {
    const doc = openPdf(mupdf, fixture('textEditMixed').bytes())
    try {
      const shows = textShows(doc, 0, readPageContent(doc, 0))
      const fonts = shows.map((s) => `${s.op}:${s.state.font?.name ?? '?'}:${s.editable ? 'page' : 'form'}`)
      log('S87 mixed shows', fonts)
      expect(shows.find((s) => !s.editable)?.state.font?.name).toBe('Helvetica')
      expect(shows.find((s) => s.state.font?.kind === 'type3')?.state.font?.readable).toBe(false)
      expect(shows.filter((s) => s.op === "'" || s.op === '"')).toHaveLength(2)
    } finally {
      doc.destroy()
    }
  })
})
