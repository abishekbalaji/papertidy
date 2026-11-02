import type { MupdfModule } from '../../src/engine/engine'
import { DocBuilder, filler, pdfString } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Tables and columns for Word, HTML and Markdown export (X2):
 * - `export-tables.pdf`: a ruled table with a bold header row; a list; a
 *   table with no lines and right-aligned numbers; a ruled table with a
 *   header cell spanning three columns; a ruled table that runs from the
 *   foot of page 2 onto page 3, its header repeated; prose and a label
 *   list that must not become tables.
 * - `export-columns.pdf`: a full-width heading over two columns, then a
 *   page of three columns.
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

/** A table the fixture holds, for the tests. */
export interface TableSpec {
  readonly page: number
  readonly rows: number
  readonly cols: number
  readonly ruled: boolean
  /** Each row's cell texts (a spanning cell once, then empty strings for what it covers). */
  readonly cells: readonly (readonly string[])[]
}

const H = 792

export function exportTableFixtures(mupdf: MupdfModule): Fixture[] {
  const helv = new mupdf.Font('Helvetica')
  const helvBold = new mupdf.Font('Helvetica-Bold')
  const width = (s: string, size: number, bold = false): number => {
    const f = bold ? helvBold : helv
    let w = 0
    for (const ch of s) w += f.advanceGlyph(f.encodeCharacter(ch))
    return w * size
  }
  /** Text with its baseline at page-space y (top-down), left- or right-aligned at x. */
  const text = (
    s: string,
    x: number,
    y: number,
    o: { size?: number; bold?: boolean; right?: boolean } = {}
  ): string => {
    const size = o.size ?? 11
    const left = o.right ? x - width(s, size, o.bold) : x
    return `BT /${o.bold ? 'F2' : 'F1'} ${size} Tf ${left.toFixed(2)} ${(H - y).toFixed(2)} Td ${pdfString(s)} Tj ET`
  }
  const line = (x0: number, y0: number, x1: number, y1: number): string =>
    `${x0} ${H - y0} m ${x1} ${H - y1} l S`
  /** A ruled grid: row tops, column edges. */
  const grid = (xs: readonly number[], ys: readonly number[]): string[] => [
    '0.75 w',
    ...ys.map((y) => line(xs[0] ?? 0, y, xs[xs.length - 1] ?? 0, y)),
    ...xs.map((x) => line(x, ys[0] ?? 0, x, ys[ys.length - 1] ?? 0))
  ]
  /** Words wrapped into lines no wider than `w`. */
  const wrap = (s: string, w: number, size: number): string[] => {
    const out: string[] = []
    let cur = ''
    for (const word of s.split(' ')) {
      const next = cur === '' ? word : `${cur} ${word}`
      if (width(next, size) > w && cur !== '') {
        out.push(cur)
        cur = word
      } else cur = next
    }
    if (cur !== '') out.push(cur)
    return out
  }
  const paragraph = (s: string, x: number, y: number, w: number, size = 11): { ops: string[]; y: number } => {
    const ops: string[] = []
    for (const l of wrap(s, w, size)) {
      ops.push(text(l, x, y, { size }))
      y += size * 1.35
    }
    return { ops, y }
  }

  const tables: TableSpec[] = []

  // --- export-tables.pdf -----------------------------------------------------------
  const b = new DocBuilder(mupdf)
  try {
    // Page 1: ruled table, list, table with no lines.
    {
      const ops: string[] = [text('Regional Figures', 72, 80, { size: 22, bold: true })]
      const intro = paragraph(
        'Revenue rose in every region this quarter, led by the north, while costs stayed flat. The figures by region and month follow.',
        72,
        110,
        468
      )
      ops.push(...intro.ops)
      const rows = [
        ['Region', 'July', 'August', 'September'],
        ['North', '120', '135', '150'],
        ['South', '98', '101', '110'],
        ['East', '87', '90', '96'],
        ['West', '77', '80', '85']
      ]
      const xs = [72, 200, 300, 400, 500]
      const top = intro.y + 6
      rows.forEach((r, i) => {
        r.forEach((c, k) => ops.push(text(c, (xs[k] ?? 0) + 5, top + 20 * i + 14, { bold: i === 0 })))
      })
      ops.push(...grid(xs, rows.map((_, i) => top + 20 * i).concat(top + 20 * rows.length)))
      tables.push({ page: 0, rows: 5, cols: 4, ruled: true, cells: rows })
      let y = top + 20 * rows.length + 30
      ops.push(text('Next steps', 72, y, { size: 15, bold: true }))
      y += 22
      for (const item of [
        'Open the west office in October.',
        'Hire two analysts.',
        'Review prices in the south.'
      ]) {
        ops.push(text('-', 80, y), text(item, 94, y))
        y += 15
      }
      y += 20
      ops.push(text('Invoice lines', 72, y, { size: 15, bold: true }))
      y += 24
      const inv = [
        ['Item', 'Qty', 'Price', 'Total'],
        ['Design work', '10', '80.00', '800.00'],
        ['Printing', '500', '0.40', '200.00'],
        ['Delivery', '1', '25.00', '25.00']
      ]
      inv.forEach((r, i) => {
        ops.push(text(r[0] ?? '', 72, y, { bold: i === 0 }))
        // Numbers right-aligned on their column's right edge.
        ;[340, 430, 520].forEach((x, k) =>
          ops.push(text(r[k + 1] ?? '', x, y, { bold: i === 0, right: true }))
        )
        y += 18
      })
      tables.push({ page: 0, rows: 4, cols: 4, ruled: false, cells: inv })
      b.addRawPage([0, 0, 612, H], ops.join('\n'))
    }
    // Page 2: a spanning header; a table that continues on page 3.
    const longRows = Array.from({ length: 14 }, (_, i) => [
      `Item ${i + 1}`,
      `${(i + 1) * 3}`,
      `${(i + 1) * 7}.00`
    ])
    {
      const ops: string[] = [text('Quarter by month', 72, 80, { size: 15, bold: true })]
      const xs = [72, 200, 300, 400, 500]
      const top = 100
      ops.push(text('Region', 77, top + 14, { bold: true }), text('Q3', 205, top + 14, { bold: true }))
      ;['July', 'August', 'September'].forEach((m, k) =>
        ops.push(text(m, (xs[k + 1] ?? 0) + 5, top + 34, { bold: true }))
      )
      const data = [
        ['North', '120', '135', '150'],
        ['South', '98', '101', '110']
      ]
      data.forEach((r, i) => {
        r.forEach((c, k) => ops.push(text(c, (xs[k] ?? 0) + 5, top + 54 + 20 * i)))
      })
      ops.push(
        '0.75 w',
        ...[0, 20, 40, 60, 80].map((d) => line(72, top + d, 500, top + d)),
        line(72, top, 72, top + 80),
        line(500, top, 500, top + 80),
        line(200, top, 200, top + 80),
        // July/August and August/September: only below the spanning cell.
        line(300, top + 20, 300, top + 80),
        line(400, top + 20, 400, top + 80)
      )
      tables.push({
        page: 1,
        rows: 4,
        cols: 4,
        ruled: true,
        cells: [['Region', 'Q3', '', ''], ['', 'July', 'August', 'September'], ...data]
      })
      // The long table: header + rows 1–8 here, header again + 9–14 on page 3.
      const lx = [72, 260, 380, 500]
      const ltop = 560
      const header = ['Item', 'Units', 'Amount']
      const here = [header, ...longRows.slice(0, 8)]
      here.forEach((r, i) => {
        r.forEach((c, k) => ops.push(text(c, (lx[k] ?? 0) + 5, ltop + 20 * i + 14, { bold: i === 0 })))
      })
      ops.push(...grid(lx, here.map((_, i) => ltop + 20 * i).concat(ltop + 20 * here.length)))
      b.addRawPage([0, 0, 612, H], ops.join('\n'))
      // Page 3: the rest, then prose and labels that are no table.
      const ops3: string[] = []
      const there = [header, ...longRows.slice(8)]
      there.forEach((r, i) => {
        r.forEach((c, k) => ops3.push(text(c, (lx[k] ?? 0) + 5, 72 + 20 * i + 14, { bold: i === 0 })))
      })
      ops3.push(...grid(lx, there.map((_, i) => 72 + 20 * i).concat(72 + 20 * there.length)))
      tables.push({ page: 1, rows: 15, cols: 3, ruled: true, cells: [header, ...longRows] })
      let y = 72 + 20 * there.length + 40
      const prose = paragraph(filler(7, 90), 72, y, 468)
      ops3.push(...prose.ops)
      y = prose.y + 20
      for (const [k, v] of [
        ['Name:', 'Example Ltd'],
        ['Phone:', '0113 496 0000'],
        ['Email:', 'accounts@example.com']
      ]) {
        ops3.push(text(k ?? '', 72, y, { bold: true }), text(v ?? '', 130, y))
        y += 15
      }
      b.addRawPage([0, 0, 612, H], ops3.join('\n'))
    }
  } catch (e) {
    b.destroy()
    throw e
  }
  const tableBytes = b.save()
  b.destroy()

  // --- export-columns.pdf --------------------------------------------------------------
  const c = new DocBuilder(mupdf)
  let columnBytes: Uint8Array
  try {
    const two: string[] = [text('Regional Notes', 72, 80, { size: 22, bold: true })]
    const left = paragraph(filler(11, 160), 72, 120, 216)
    const right = paragraph(filler(12, 160), 324, 120, 216)
    two.push(...left.ops, ...right.ops)
    c.addRawPage([0, 0, 612, H], two.join('\n'))
    const three: string[] = []
    ;[72, 238, 404].forEach((x, k) => three.push(...paragraph(filler(20 + k, 110), x, 80, 136).ops))
    c.addRawPage([0, 0, 612, H], three.join('\n'))
    columnBytes = c.save()
  } finally {
    c.destroy()
  }

  return [
    {
      name: 'exportTables',
      file: 'export-tables.pdf',
      bytes: tableBytes,
      entry: {
        description:
          'Tables for export (X2): ruled with a bold header row, unruled with right-aligned numbers, a header cell spanning three columns, a ruled table running onto the next page with its header repeated; a list, prose and label lines that are no tables',
        pageCount: 3,
        textByPage: { 0: ['Regional Figures', 'September'], 2: ['Item 14'] },
        expect: { tables }
      }
    },
    {
      name: 'exportColumns',
      file: 'export-columns.pdf',
      bytes: columnBytes,
      entry: {
        description: 'A full-width heading over two columns, then a page of three columns (X2)',
        pageCount: 2,
        expect: {
          columns: [
            { page: 0, count: 2 },
            { page: 1, count: 3 }
          ]
        }
      }
    }
  ]
}
