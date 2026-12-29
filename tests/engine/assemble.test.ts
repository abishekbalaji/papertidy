import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import {
  OUTPUT_OPTIONS,
  copyOutline,
  extractDocument,
  interleaveDocuments,
  interleaveOrder,
  mergeDocuments,
  planBySize,
  planParts,
  safeFileLabel
} from '../../src/engine/pages/assemble'
import type { MupdfModule } from '../../src/engine/engine'
import type { MergeSource } from '../../src/shared/engine-types'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const open = (name: string): Mupdf.PDFDocument => new mupdf.PDFDocument(fixture(name).bytes())

/** Reopens a document from its saved bytes, as a reader would see it. */
function saved(doc: Mupdf.PDFDocument): Mupdf.PDFDocument {
  return new mupdf.PDFDocument(doc.saveToBuffer(OUTPUT_OPTIONS).asUint8Array().slice())
}

function names(doc: Mupdf.PDFDocument): string[] {
  const out: string[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const m = /(?:Organizer page|Page) (\d+)/.exec(doc.loadPage(i).toStructuredText('').asText())
    out.push(m?.[1] ?? '?')
  }
  return out
}

function outline(doc: Mupdf.PDFDocument): string[] {
  const pageNames = names(doc)
  const out: string[] = []
  type Item = NonNullable<ReturnType<Mupdf.PDFDocument['loadOutline']>>[number]
  const walk = (items: readonly Item[], depth: number): void => {
    for (const it of items) {
      const p = it.page ?? -1
      out.push(`${'  '.repeat(depth)}${it.title ?? ''}=${p >= 0 ? (pageNames[p] ?? '?') : 'none'}`)
      if (it.down) walk(it.down, depth + 1)
    }
  }
  walk(doc.loadOutline() ?? [], 0)
  return out
}

describe('extract (M5)', () => {
  it('copies the pages with their annotations, fields and the bookmarks into them', () => {
    const out = saved(extractDocument(open('organizer'), [1, 2, 3]))
    expect(names(out)).toEqual(['2', '3', '4'])
    expect(outline(out)).toEqual(['Part A=none', '  A.2=2', '  A.3=3', 'Part B=4'])
    expect(
      out
        .loadPage(0)
        .getWidgets()
        .map((w) => w.getName())
    ).toEqual(['p2name'])
    expect(
      out
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getType())
    ).toEqual(['Text', 'Text'])
    expect(out.loadPage(2).getAnnotations()[0]?.getType()).toBe('Highlight')
  })

  it('keeps an XYZ bookmark’s position', () => {
    const src = open('simple')
    src.outlineIterator().insert({
      title: 'Exact',
      uri: src.formatLinkURI(new mupdf.LinkDestination(0, 1, 'XYZ', 72, 300, 0, 0, 1.5)),
      open: false
    })
    const out = saved(extractDocument(src, [1]))
    const [item] = out.loadOutline() ?? []
    const d = out.resolveLinkDestination(item?.uri ?? '')
    expect(d).toMatchObject({ type: 'XYZ', page: 0, x: 72, y: 300 })
  })
})

describe('copyOutline (M5 merge)', () => {
  it('appends a source’s outline under a new top-level item, after what is there', () => {
    const dst = open('outline')
    const src = open('organizer')
    const before = outline(dst).filter((l) => !l.startsWith(' '))
    const n = dst.countPages()
    // As if the organizer's 6 pages were appended after the outline fixture's.
    const map = new Map([0, 1, 2, 3, 4, 5].map((p) => [p, p] as const))
    const written = copyOutline(src, dst, map, { title: 'organizer.pdf', page: 0 })
    expect(written).toBe(7)
    const top = (dst.loadOutline() ?? []).map((i) => i.title)
    expect(top).toEqual([...before.map((l) => l.split('=')[0]), 'organizer.pdf'])
    const last = (dst.loadOutline() ?? []).at(-1)
    expect(last?.down?.map((i) => i.title)).toEqual(['Part A', 'Part B'])
    expect(last?.down?.[0]?.down?.map((i) => i.title)).toEqual(['A.2', 'A.3'])
    expect(n).toBe(dst.countPages())
  })
})

describe('split plans (M5)', () => {
  it('ranges, every N pages, top-level bookmarks', () => {
    const doc = open('organizer')
    expect(planParts(doc, { mode: 'ranges', groups: [[0, 1], [4], [2, 3, 5]] })).toEqual([
      { label: '01', pages: [0, 1] },
      { label: '02', pages: [4] },
      { label: '03', pages: [2, 3, 5] }
    ])
    expect(planParts(doc, { mode: 'every', pages: 4 }).map((p) => p.pages)).toEqual([
      [0, 1, 2, 3],
      [4, 5]
    ])
    expect(planParts(doc, { mode: 'bookmarks' })).toEqual([
      { label: '01 Part A', pages: [0, 1, 2] },
      { label: '02 Part B', pages: [3, 4, 5] }
    ])
    // pages500 has a bookmark every 50 pages, from page 1.
    const long = planParts(open('pages500'), { mode: 'bookmarks' })
    expect(long).toHaveLength(10)
    expect(long[1]).toMatchObject({ label: '02 Section at page 51' })
    expect(long[1]?.pages).toHaveLength(50)
    // No bookmarks: nothing to split by.
    expect(planParts(open('simple'), { mode: 'bookmarks' })).toEqual([])
  })

  it('by size: every part fits, pages stay in order, a page too big alone gets its own part', () => {
    const doc = open('pages500')
    const whole = doc.saveToBuffer(OUTPUT_OPTIONS).getLength()
    const limit = Math.ceil(whole / 4)
    const done: number[] = []
    const { parts, oversized } = planBySize(doc, limit, (p) => done.push(p))
    expect(oversized).toEqual([])
    expect(parts.length).toBeGreaterThanOrEqual(4)
    expect(parts.flatMap((p) => p.pages)).toEqual(Array.from({ length: 500 }, (_, i) => i))
    for (const part of parts) {
      const out = extractDocument(doc, part.pages)
      expect(out.saveToBuffer(OUTPUT_OPTIONS).getLength()).toBeLessThanOrEqual(limit)
    }
    expect(done.at(-1)).toBe(500)

    const tiny = planBySize(open('simple'), 100, () => undefined)
    expect(tiny.oversized).toEqual([0, 1])
    expect(tiny.parts.map((p) => p.pages)).toEqual([[0], [1]])
  })

  it('bookmark titles become safe file names', () => {
    expect(safeFileLabel('Chapter 1: Intro / "Basics"?')).toBe('Chapter 1 Intro Basics')
    expect(safeFileLabel('..')).toBe('')
    expect(safeFileLabel('x'.repeat(100))).toHaveLength(60)
  })
})

describe('merge and interleave (M5)', () => {
  const src = (name: string, pages?: number[]): MergeSource => {
    const bytes = fixture(name).bytes()
    const n = fixture(name).pageCount
    return { name: `${name}.pdf`, bytes, pages: pages ?? Array.from({ length: n }, (_, i) => i) }
  }

  it('one file after another, each file’s bookmarks under its name', () => {
    const r = mergeDocuments(
      [src('organizer', [3, 4, 5]), src('simple'), src('organizer', [0, 1])],
      () => undefined
    )
    if (!r.ok) throw new Error(r.code)
    const out = saved(r.doc)
    expect(names(out)).toEqual(['4', '5', '6', '?', '?', '1', '2'])
    expect(outline(out)).toEqual([
      'organizer=4',
      '  Part B=4',
      '    B.5=5',
      '    B.6=6',
      'simple=?',
      'organizer=1',
      '  Part A=1',
      '    A.2=2'
    ])
    const fields = (d: Mupdf.PDFDocument): string[] => {
      const list: string[] = []
      d.getTrailer()
        .get('Root', 'AcroForm', 'Fields')
        .forEach((f) => list.push(f.get('T').asString()))
      return list
    }
    // The radio group (its widget is on organizer page 5) and the text field on page 2.
    expect(fields(out)).toEqual(['choice', 'p2name'])
    // The same file twice: the second copy's fields get free names.
    const twice = mergeDocuments([src('organizer', [1]), src('organizer', [1])], () => undefined)
    if (!twice.ok) throw new Error(twice.code)
    expect(fields(saved(twice.doc))).toEqual(['p2name', 'p2name_2'])
  })

  it('names the file it couldn’t read', () => {
    const locked = src('userPassword', [0])
    const r = mergeDocuments([src('simple'), locked], () => undefined)
    expect(r).toMatchObject({ ok: false, code: 'PASSWORD_REQUIRED', source: 'userPassword.pdf' })
    const ok = mergeDocuments(
      [{ ...locked, password: fixture('userPassword').userPassword ?? '' }],
      () => undefined
    )
    expect(ok.ok).toBe(true)
    expect(mergeDocuments([src('simple', [7])], () => undefined)).toMatchObject({
      ok: false,
      code: 'NO_SUCH_PAGE'
    })
  })

  it('interleave: fronts and backs alternate; backs may run in reverse; extra pages go last', () => {
    expect(interleaveOrder(3, 3, false)).toEqual([0, 3, 1, 4, 2, 5])
    expect(interleaveOrder(3, 3, true)).toEqual([0, 5, 1, 4, 2, 3])
    expect(interleaveOrder(3, 1, false)).toEqual([0, 3, 1, 2])
    const r = interleaveDocuments(src('organizer', []), src('simple', []), true)
    if (!r.ok) throw new Error(r.code)
    const out = saved(r.doc)
    // Organizer pages 1-6 are the fronts; simple's 2 pages, reversed, the backs.
    const text = (i: number): string => out.loadPage(i).toStructuredText('').asText()
    expect(names(out)).toEqual(['1', '?', '2', '?', '3', '4', '5', '6'])
    expect(text(1)).toContain('Second page')
    expect(text(3)).toContain('Hello Folio')
  })
})
