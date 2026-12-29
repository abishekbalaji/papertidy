import { beforeAll, describe, expect, it } from 'vitest'
import type { TableSpec } from '../../scripts/fixtures/export-tables'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { buildModel, type Block, type ExportModel } from '../../src/engine/export/model'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'

// X2 spike S90: tables (ruled, by MuPDF's table finder; unruled, by
// alignment) and page columns found in the export model: every fixture
// table with its rows, columns and text; no tables where there are none.

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  new Engine(mupdf)
})

function model(name: string, to?: number): ExportModel {
  const doc = mupdf.Document.openDocument(fixture(name).bytes(), 'application/pdf')
  try {
    return buildModel(doc, { images: false, ...(to !== undefined ? { to } : {}) })
  } finally {
    doc.destroy()
  }
}

type Table = Extract<Block, { kind: 'table' }>
const tables = (m: ExportModel): Table[] => m.blocks.filter((b): b is Table => b.kind === 'table')
const cellTexts = (t: Table): string[][] =>
  t.rows.map((r) =>
    r.map((c) =>
      c
        ? c.spans
            .map((s) => s.text)
            .join('')
            .trim()
        : ''
    )
  )

describe('S90: tables and columns in the export model', () => {
  it('finds every fixture table with its rows, columns, text and merged cell', () => {
    const want = (fixture('exportTables').expect as { tables: TableSpec[] }).tables
    const got = tables(model('exportTables'))
    log(
      'S90 tables',
      got.map((t) => ({ rows: t.rows.length, cols: t.widths.length, ruled: t.ruled, header: t.header }))
    )
    expect(got).toHaveLength(want.length)
    want.forEach((w, k) => {
      const t = got[k]
      expect(t?.rows.length, `table ${k} rows`).toBe(w.rows)
      expect(t?.widths.length, `table ${k} cols`).toBe(w.cols)
      expect(t?.ruled).toBe(w.ruled)
      expect(cellTexts(t as Table)).toEqual(w.cells)
      expect(t?.header).toBeGreaterThanOrEqual(1)
    })
    // The spanning "Q3" header covers three columns.
    expect(got[2]?.rows[0]?.[1]?.colSpan).toBe(3)
    expect(got[2]?.header).toBe(2)
  })

  it('finds the columns', () => {
    const cols = model('exportColumns').blocks.flatMap((b) => (b.kind === 'columns' ? [b.count] : []))
    log('S90 columns', cols)
    expect(cols).toEqual([2, 1, 3, 1])
  })

  it('finds no tables in fixtures that have none', () => {
    const counts: Record<string, { tables: number; columns: number }> = {}
    for (const [name, to] of [
      ['simple', undefined],
      ['exportStructure', undefined],
      ['textFeatures', undefined],
      ['nonLatinGenerated', undefined],
      ['properties', undefined],
      ['secrets', undefined],
      ['sanitize', undefined],
      ['organizer', undefined],
      ['forms', undefined],
      ['annotated', undefined],
      ['textEditStandard', undefined],
      ['textEditMixed', undefined],
      ['textEditOverlap', undefined],
      ['pages500', 20]
    ] as const) {
      const m = model(name, to)
      counts[name] = {
        tables: tables(m).length,
        columns: m.blocks.filter((b) => b.kind === 'columns').length
      }
    }
    log('S90 false positives', counts)
    for (const c of Object.values(counts)) expect(c.tables).toBe(0)
  })
})
