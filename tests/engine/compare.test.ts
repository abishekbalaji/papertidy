import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { FAINT_PATCH, FIGURE_BLOCK } from '../../scripts/fixtures/compare'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { alignPages, textHashes } from '../../src/engine/compare/align'
import { compareDocuments } from '../../src/engine/compare/compare'
import { diffTokens } from '../../src/engine/compare/diff'
import { exportComparison } from '../../src/engine/compare/export'
import { loadFont } from '../../src/engine/content/fonts'
import { cellDiff } from '../../src/engine/compare/visual'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import {
  CELL_PT,
  DEFAULT_SENSITIVITY,
  regions,
  summarize,
  thresholdFor,
  type CompareResult
} from '../../src/shared/compare/compare'
import { saveForInterop } from '../spikes/helpers'
import { fixture } from '../support/fixtures'
import { slack } from '../support/timing'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const open = (bytes: Uint8Array): Mupdf.Document => mupdf.Document.openDocument(bytes, 'application/pdf')
const words = (s: string): string[] => s.split(' ').filter(Boolean)

function compare(a: Uint8Array, b: Uint8Array): CompareResult {
  const da = open(a)
  const db = open(b)
  try {
    return compareDocuments(da, db, () => undefined)
  } finally {
    da.destroy()
    db.destroy()
  }
}

describe('token diff (M15)', () => {
  it('finds the edits, and replacements as one', () => {
    expect(diffTokens(words('a b c d'), words('a b c d'))).toEqual([])
    expect(diffTokens(words('a b c d'), words('a x c d'))).toEqual([
      { kind: 'replace', a0: 1, a1: 2, b0: 1, b1: 2 }
    ])
    expect(diffTokens(words('a b c'), words('a b y c'))).toEqual([
      { kind: 'insert', a0: 2, a1: 2, b0: 2, b1: 3 }
    ])
    expect(diffTokens(words('a b c'), words('a c'))).toEqual([{ kind: 'delete', a0: 1, a1: 2, b0: 1, b1: 1 }])
    expect(diffTokens([], words('a b'))).toEqual([{ kind: 'insert', a0: 0, a1: 0, b0: 0, b1: 2 }])
    expect(diffTokens(words('a b'), [])).toEqual([{ kind: 'delete', a0: 0, a1: 2, b0: 0, b1: 0 }])
  })

  it('repeated tokens (no unique anchors) go through Myers', () => {
    const a = words('x y x y x y x')
    const b = words('x y x x y x y x')
    const edits = diffTokens(a, b)
    expect(edits).toHaveLength(1)
    expect(edits[0]?.kind).toBe('insert')
    // Applying the edits to a gives b.
    const out: string[] = []
    let i = 0
    for (const e of edits) {
      out.push(...a.slice(i, e.a0), ...b.slice(e.b0, e.b1))
      i = e.a1
    }
    out.push(...a.slice(i))
    expect(out).toEqual(b)
  })

  it('applying the edits always gives the new side (random cases)', () => {
    let seed = 7
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) >>> 0
      return seed % n
    }
    for (let t = 0; t < 200; t++) {
      const a = Array.from({ length: rnd(40) }, () => 'abcde'[rnd(5)] ?? 'a')
      const b = [...a]
      for (let k = rnd(6); k > 0; k--) {
        const at = rnd(b.length + 1)
        if (rnd(2)) b.splice(at, 1)
        else b.splice(at, 0, 'xyz'[rnd(3)] ?? 'x')
      }
      const out: string[] = []
      let i = 0
      for (const e of diffTokens(a, b, t % 2 ? 3 : 2000)) {
        out.push(...a.slice(i, e.a0), ...b.slice(e.b0, e.b1))
        i = e.a1
      }
      out.push(...a.slice(i))
      expect(out).toEqual(b)
    }
  })

  it('past the cap a stretch is replaced whole; 50 000 words with a few edits stay fast', () => {
    const a = words('p q p q p q p q')
    const b = words('q p q p q p q p')
    expect(diffTokens(a, b, 1)).toEqual([{ kind: 'replace', a0: 0, a1: 8, b0: 0, b1: 8 }])
    const big = Array.from({ length: 50_000 }, (_, i) => `w${i % 997}`)
    const changed = [...big]
    changed.splice(20_000, 1, 'NEW')
    changed.splice(40_000, 0, 'MORE')
    const t = performance.now()
    const edits = diffTokens(big, changed)
    expect(performance.now() - t).toBeLessThan(3000 * slack)
    expect(edits.map((e) => e.kind)).toEqual(['replace', 'insert'])
  })
})

describe('page alignment (M15)', () => {
  const page = (seed: number): { hashes: Uint32Array | null; thumb: null } => ({
    hashes: textHashes(Array.from({ length: 60 }, (_, i) => `s${seed}w${i}`)),
    thumb: null
  })

  it('pairs in order; leftovers are deleted, inserted or moved', () => {
    const a = [1, 2, 3, 4, 5].map(page)
    const b = [5, 1, 2, 9, 4].map(page)
    expect(alignPages(a, b)).toEqual([
      { kind: 'moved', a: 4, b: 0, similarity: 1 },
      { kind: 'pair', a: 0, b: 1, similarity: 1 },
      { kind: 'pair', a: 1, b: 2, similarity: 1 },
      { kind: 'deleted', a: 2 },
      { kind: 'inserted', b: 3 },
      { kind: 'pair', a: 3, b: 4, similarity: 1 }
    ])
    expect(alignPages([], [])).toEqual([])
    expect(alignPages([page(1)], [])).toEqual([{ kind: 'deleted', a: 0 }])
  })

  it(
    '1000 pages against 1000 in reasonable time',
    () => {
      const a = Array.from({ length: 1000 }, (_, i) => page(i))
      const b = [...a.slice(0, 500), page(5000), ...a.slice(500)]
      const t = performance.now()
      const rows = alignPages(a, b)
      expect(performance.now() - t).toBeLessThan(15_000 * slack)
      expect(rows.filter((r) => r.kind === 'pair')).toHaveLength(1000)
      expect(rows[500]).toEqual({ kind: 'inserted', b: 500 })
    },
    30_000 * slack
  )
})

describe('visual diff (M15)', () => {
  const white = (w: number, h: number): { width: number; height: number; pixels: Uint8Array } => ({
    width: w,
    height: h,
    pixels: new Uint8Array(w * h * 3).fill(255)
  })

  it('cells hold the largest difference; regions box them; the threshold filters', () => {
    const a = white(40, 40)
    const b = white(40, 40)
    // A grey block at pixels 8–15, and one faint pixel far away.
    for (let y = 8; y < 16; y++)
      for (let x = 8; x < 16; x++) b.pixels.fill(100, (y * 40 + x) * 3, (y * 40 + x) * 3 + 3)
    b.pixels[(36 * 40 + 36) * 3] = 250
    const d = cellDiff(a, b)
    expect(d.max).toBe(155)
    expect(regions(d, 0)).toHaveLength(2)
    expect(regions(d, 10)).toEqual([[2 * CELL_PT, 2 * CELL_PT, 4 * CELL_PT, 4 * CELL_PT]])
    expect(regions(d, 200)).toEqual([])
    expect(cellDiff(a, white(40, 40)).max).toBe(0)
    // A smaller page: the missing part is white paper, so no difference.
    expect(cellDiff(white(40, 40), white(30, 40)).max).toBe(0)
    expect(thresholdFor(100)).toBe(0)
    expect(thresholdFor(0)).toBe(254)
  })
})

describe('the comparison fixtures (M15 acceptance)', () => {
  let r: CompareResult
  beforeAll(() => {
    r = compare(fixture('compareOld').bytes(), fixture('compareNew').bytes())
  })

  it('pages: the known pairs, the deleted, inserted and moved pages', () => {
    const expected = fixture('compareNew').expect as {
      pairs: [number, number][]
      deleted: number[]
      inserted: number[]
      moved: [number, number][]
    }
    const pairs = r.rows.flatMap((x) => (x.kind === 'pair' ? [[x.a, x.b]] : []))
    expect(pairs).toEqual(expected.pairs)
    expect(r.rows.flatMap((x) => (x.kind === 'deleted' ? [x.a] : []))).toEqual(expected.deleted)
    expect(r.rows.flatMap((x) => (x.kind === 'inserted' ? [x.b] : []))).toEqual(expected.inserted)
    expect(r.rows.flatMap((x) => (x.kind === 'moved' ? [[x.a, x.b]] : []))).toEqual(expected.moved)
    // Display order follows the new document, the deleted page where it was.
    expect(r.rows.map((x) => x.kind)).toEqual([
      'moved',
      'pair',
      'pair',
      'pair',
      'deleted',
      'inserted',
      'pair',
      'pair',
      'pair'
    ])
    expect(r.textless).toEqual({ old: 1, new: 1 })
  })

  it('text: exactly the edits made, with where they are on each side', () => {
    expect(r.text.map((c) => [c.kind, c.oldText, c.newText])).toEqual([
      ['replace', 'seven', 'eight'],
      ['insert', '', 'very'],
      ['delete', 'really', ''],
      ['insert', '', 'An extra line was added here at the top.']
    ])
    const [replace, insert, del, line] = r.text
    expect(replace?.old.map((w) => w.page)).toEqual([0])
    expect(replace?.new.map((w) => w.page)).toEqual([1])
    // The insertion's place on the old page: just after "two".
    expect(insert?.oldAt?.page).toBe(0)
    expect(insert?.new[0]?.page).toBe(1)
    expect(del?.newAt?.page).toBe(1)
    expect(line?.new.every((w) => w.page === 2)).toBe(true)
    // At a page break the caret goes on the paired page: before old page 2's first word.
    expect(line?.oldAt?.page).toBe(1)
    // The word's quad covers the word: "seven" sits on the report's second line.
    const q = replace?.old[0]?.quads[0] ?? []
    expect(q[0]).toBeGreaterThan(72)
    expect(q[1]).toBeGreaterThan(72)
    expect(q[5]).toBeLessThan(110)
  })

  it('visual: the figure differs only in its block; the scan and the moved page are the same', () => {
    const t = thresholdFor(DEFAULT_SENSITIVITY)
    const rowOf = (a: number): number => r.rows.findIndex((x) => 'a' in x && x.a === a)
    const fig = r.visual.find((v) => v.row === rowOf(4))
    expect(fig).toBeDefined()
    const boxes = fig ? regions(fig, t) : []
    expect(boxes).toHaveLength(1)
    const [x0, y0, x1, y1] = boxes[0] ?? [0, 0, 0, 0]
    expect(x0).toBeLessThanOrEqual(FIGURE_BLOCK[0])
    expect(y0).toBeLessThanOrEqual(FIGURE_BLOCK[1])
    expect(x1).toBeGreaterThanOrEqual(FIGURE_BLOCK[2])
    expect(y1).toBeGreaterThanOrEqual(FIGURE_BLOCK[3])
    expect(x1 - x0).toBeLessThan(FIGURE_BLOCK[2] - FIGURE_BLOCK[0] + 2 * CELL_PT + 1)
    // The sensitivity slider: the faint patch (a difference of 13) shows only when very sensitive.
    if (!fig) throw new Error('figure row')
    expect(regions(fig, thresholdFor(95))).toHaveLength(1)
    const sensitive = regions(fig, thresholdFor(100))
    expect(sensitive).toHaveLength(2)
    const patch = sensitive.find((b) => b[0] > FIGURE_BLOCK[2]) ?? [0, 0, 0, 0]
    patch.forEach((v, i) => {
      expect(Math.abs(v - (FAINT_PATCH[i] ?? 0))).toBeLessThanOrEqual(CELL_PT)
    })
    expect(r.visual.find((v) => v.row === rowOf(6))?.max).toBe(0)
    expect(r.visual.find((v) => v.row === rowOf(5))?.max).toBe(0)
    // Letter → A4: the size change is flagged, nothing else.
    const sized = r.visual.find((v) => v.row === rowOf(7))
    expect(sized?.sizeChanged).toBe(true)
    expect(r.visual.filter((v) => v.sizeChanged)).toHaveLength(1)

    expect(summarize(r, t)).toMatchObject({
      inserted: 2,
      deleted: 1,
      replaced: 1,
      pagesInserted: 1,
      pagesDeleted: 1,
      pagesMoved: 1,
      pagesResized: 1
    })
  })

  it('a document against itself: no changes at all', () => {
    const bytes = fixture('compareOld').bytes()
    const same = compare(bytes, bytes)
    expect(same.text).toEqual([])
    expect(same.rows.every((x) => x.kind === 'pair')).toBe(true)
    expect(same.visual.every((v) => v.max === 0 && !v.sizeChanged)).toBe(true)
  })

  it('a long document with one line changed', () => {
    const bytes = fixture('pages500').bytes()
    const doc = open(bytes).asPDF()
    if (!doc) throw new Error('pdf')
    const page = doc.loadPage(250) as Mupdf.PDFPage
    const contents = page.getObject().get('Contents')
    const src = contents.readStream().asString()
    contents.writeStream(src.replace('(Page 251 of 500)', '(Page 251 of 500 revised)'))
    const changed = doc.saveToBuffer('').asUint8Array().slice()
    doc.destroy()
    const da = open(bytes)
    const db = open(changed)
    const t = performance.now()
    let calls = 0
    const res = compareDocuments(da, db, () => {
      calls++
    })
    const ms = performance.now() - t
    da.destroy()
    db.destroy()
    process.stdout.write(`COMPARE 500 pages ${Math.round(ms)} ms\n`)
    expect(res.text.map((c) => [c.kind, c.newText])).toEqual([['insert', 'revised']])
    expect(res.visual.filter((v) => v.max > 0).map((v) => v.row)).toEqual([250])
    expect(calls).toBeGreaterThan(1000)
  }, 120_000)
})

describe('Export Annotated PDF (M15)', () => {
  const font = (file: string): Uint8Array =>
    new Uint8Array(readFileSync(join(__dirname, '../../node_modules/@expo-google-fonts/noto-sans', file)))

  function exported(newBytes: Uint8Array, password?: string): { bytes: Uint8Array; summaryPages: number } {
    const r = compare(fixture('compareOld').bytes(), fixture('compareNew').bytes())
    const doc = open(newBytes).asPDF()
    if (!doc) throw new Error('pdf')
    if (password) doc.authenticatePassword(password)
    try {
      return exportComparison(
        doc,
        r,
        {
          oldName: 'compare-old.pdf',
          newName: 'compare-new.pdf',
          threshold: thresholdFor(DEFAULT_SENSITIVITY)
        },
        loadFont({ kind: 'bundled', id: 'noto-sans' }, font('400Regular/NotoSans_400Regular.ttf')),
        loadFont({ kind: 'bundled', id: 'noto-sans-bold' }, font('700Bold/NotoSans_700Bold.ttf')),
        password
      )
    } finally {
      doc.destroy()
    }
  }

  type Found = { type: string; contents: string; author: string; bounds: number[] }
  function annots(doc: Mupdf.PDFDocument, page: number): Found[] {
    const p = doc.loadPage(page)
    try {
      return p.getAnnotations().map((a) => ({
        type: a.getType(),
        contents: a.getContents(),
        author: a.getAuthor(),
        bounds: [...a.getBounds()]
      }))
    } finally {
      p.destroy()
    }
  }

  it('summary pages first, then the new version with the changes as standard annotations', () => {
    const { bytes, summaryPages } = exported(fixture('compareNew').bytes())
    saveForInterop('m15-comparison.pdf', bytes)
    const doc = open(bytes).asPDF()
    if (!doc) throw new Error('pdf')
    try {
      expect(summaryPages).toBe(1)
      expect(doc.countPages()).toBe(9)
      const summary = doc.loadPage(0).toStructuredText('preserve-whitespace').asText()
      for (const s of [
        'Comparison',
        'Old: compare-old.pdf',
        'New: compare-new.pdf',
        'Text: 1 replaced, 2 inserted, 1 deleted',
        'Pages: 1 inserted, 1 deleted, 1 moved',
        'New p. 2: Replaced “seven” with “eight”',
        'Old p. 1: Deleted “really”',
        'Old page 4 deleted',
        'Page 8: size 612 × 792 pt to 595 × 842 pt',
        'Page 6: 1 area looks different'
      ])
        expect(summary).toContain(s)
      const at = (b: number): Found[] => annots(doc, summaryPages + b)
      expect(at(0).map((a) => [a.type, a.contents])).toEqual([['FreeText', 'Moved: this was old page 6']])
      const report = at(1)
      expect(report.every((a) => a.author === 'PaperTidy Compare')).toBe(true)
      expect(report.map((a) => [a.type, a.contents])).toEqual([
        ['Highlight', 'Replaced “seven” with “eight”'],
        ['Highlight', 'Inserted: very'],
        ['Caret', 'Deleted: really']
      ])
      // The highlight covers the word.
      const hit = doc.loadPage(summaryPages + 1).search('eight', '')[0]?.[0] ?? []
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = report[0]?.bounds ?? []
      expect(x0).toBeLessThanOrEqual((hit[0] ?? 0) + 0.5)
      expect(y0).toBeLessThanOrEqual((hit[1] ?? 0) + 0.5)
      expect(x1).toBeGreaterThanOrEqual((hit[6] ?? 0) - 0.5)
      expect(y1).toBeGreaterThanOrEqual((hit[7] ?? 0) - 0.5)
      expect(at(2).map((a) => a.contents)).toEqual(['Inserted: An extra line was added here at the top.'])
      expect(at(4).map((a) => [a.type, a.contents])).toEqual([
        ['Text', 'Old page 4 was deleted before this page.'],
        ['FreeText', 'Inserted page: not in the old version']
      ])
      // Visual boxes only where the change isn't text: none on the shifted text pages.
      expect(at(3)).toEqual([])
      expect(at(5).map((a) => [a.type, a.contents])).toEqual([
        ['Square', 'Looks different from the old version']
      ])
      expect(at(6)).toEqual([])
      expect(at(7).map((a) => [a.type, a.contents])).toEqual([
        ['Text', 'Page size changed: 612 × 792 pt to 595 × 842 pt']
      ])
    } finally {
      doc.destroy()
    }
  })

  it('a password-protected new version: the comparison is written without its password', () => {
    const src = open(fixture('compareNew').bytes()).asPDF()
    if (!src) throw new Error('pdf')
    const locked = src
      .saveToBuffer('encrypt=aes-256,user-password=open,owner-password=owner')
      .asUint8Array()
      .slice()
    src.destroy()
    const { bytes } = exported(locked, 'owner')
    const doc = open(bytes)
    expect(doc.needsPassword()).toBe(false)
    expect(doc.countPages()).toBe(9)
    doc.destroy()
  })
})
