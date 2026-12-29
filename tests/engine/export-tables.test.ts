import { inflateRawSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { DocBuilder } from '../../scripts/fixtures/builders'
import type { TableSpec } from '../../scripts/fixtures/export-tables'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { modelToDocx } from '../../src/engine/export/docx'
import { modelToHtml } from '../../src/engine/export/html'
import { modelToMarkdown } from '../../src/engine/export/markdown'
import { buildModel, type ExportModel } from '../../src/engine/export/model'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

// X2: tables and page columns in Word, HTML and Markdown export.

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  new Engine(mupdf)
})

function model(name: string): ExportModel {
  const doc = mupdf.Document.openDocument(fixture(name).bytes(), 'application/pdf')
  try {
    return buildModel(doc, { images: true })
  } finally {
    doc.destroy()
  }
}

/** A zip's entries (stored or deflated), by name. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const b = Buffer.from(bytes)
  const out = new Map<string, Uint8Array>()
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = b.readUInt16LE(eocd + 10)
  let at = b.readUInt32LE(eocd + 16)
  for (let k = 0; k < count; k++) {
    const method = b.readUInt16LE(at + 10)
    const size = b.readUInt32LE(at + 20)
    const nameLen = b.readUInt16LE(at + 28)
    const extra = b.readUInt16LE(at + 30)
    const comment = b.readUInt16LE(at + 32)
    const local = b.readUInt32LE(at + 42)
    const name = b.subarray(at + 46, at + 46 + nameLen).toString('utf8')
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28)
    const data = b.subarray(start, start + size)
    out.set(name, method === 8 ? inflateRawSync(data) : data)
    at += 46 + nameLen + extra + comment
  }
  return out
}

async function documentXml(m: ExportModel, save?: string): Promise<string> {
  const docx = await modelToDocx(m, 'x')
  if (save) saveForInterop(save, docx)
  const xml = unzip(docx).get('word/document.xml')
  if (!xml) throw new Error('no document.xml')
  return Buffer.from(xml).toString('utf8')
}

const tablesOf = (xml: string): string[] => xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? []
const textOf = (xml: string): string =>
  (xml.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('|')

describe('tables in Word (X2)', () => {
  it('each fixture table as a Word table: columns, borders when ruled, header rows, merged cell, text in cells', async () => {
    const xml = await documentXml(model('exportTables'), 'x2-tables.docx')
    const want = (fixture('exportTables').expect as { tables: TableSpec[] }).tables
    const tables = tablesOf(xml)
    expect(tables).toHaveLength(want.length)
    tables.forEach((t, k) => {
      const w = want[k]
      if (!w) return
      expect((t.match(/<w:gridCol /g) ?? []).length, `table ${k} columns`).toBe(w.cols)
      expect((t.match(/<w:tr>/g) ?? []).length, `table ${k} rows`).toBe(w.rows)
      expect(t.includes('<w:tblBorders>'), `table ${k} borders`).toBe(w.ruled)
      expect(t).toContain('<w:tblHeader/>')
      const text = textOf(t)
      for (const cell of w.cells.flat().filter((c) => c !== '')) expect(text, `table ${k}`).toContain(cell)
    })
    // "Q3" spans three columns; the table that ran onto page 3 is one, its header once.
    expect(tables[2]).toMatch(
      /<w:gridSpan w:val="3"\/><\/w:tcPr><w:p><w:pPr><w:spacing w:after="0"\/><\/w:pPr><w:r><w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">Q3/
    )
    expect((textOf(tables[3] ?? '').match(/Amount/g) ?? []).length).toBe(1)
    // Text outside tables stays paragraphs: the list, the prose and the labels.
    const outside = textOf(xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, ''))
    for (const s of ['Open the west office in October.', 'Name:', 'Example Ltd', 'Regional Figures'])
      expect(outside).toContain(s)
  })

  it('a cell merged down: the rows below hold a vMerge placeholder', async () => {
    const cell = (text: string, rowSpan = 1) => ({
      spans: [{ text, bold: false, italic: false }],
      colSpan: 1,
      rowSpan
    })
    const xml = await documentXml({
      title: null,
      blocks: [
        {
          kind: 'table',
          ruled: true,
          widths: [100, 100],
          header: 0,
          rows: [
            [cell('Tall', 2), cell('a')],
            [null, cell('b')]
          ]
        }
      ]
    })
    expect(xml).toContain('<w:vMerge w:val="restart"/>')
    expect(xml).toMatch(/<w:vMerge\/><\/w:tcPr><w:p\/><\/w:tc><w:tc>.*b<\/w:t>/)
  })

  it('page columns as sections: two, then one, then three', async () => {
    const xml = await documentXml(model('exportColumns'), 'x2-columns.docx')
    expect([...xml.matchAll(/<w:cols w:num="(\d)"/g)].map((m) => Number(m[1]))).toEqual([1, 2, 1, 3, 1])
    expect(xml.match(/<w:type w:val="continuous"\/>/g)).toHaveLength(5)
  })
})

describe('header rows (X2)', () => {
  it('a table bold throughout has one header row, not all but its last', () => {
    const b = new DocBuilder(mupdf)
    const ops = ['0.75 w']
    const xs = [72, 200, 300, 400]
    const ys = [100, 120, 140, 160, 180]
    for (const y of ys) ops.push(`72 ${792 - y} m 400 ${792 - y} l S`)
    for (const x of xs) ops.push(`${x} ${792 - 100} m ${x} ${792 - 180} l S`)
    ys.slice(0, 4).forEach((y, r) => {
      xs.slice(0, 3).forEach((x, c) =>
        ops.push(`BT /F2 11 Tf ${x + 5} ${792 - y - 14} Td (R${r}C${c}) Tj ET`)
      )
    })
    b.addRawPage([0, 0, 612, 792], ops.join('\n'))
    const doc = mupdf.Document.openDocument(b.save(), 'application/pdf')
    b.destroy()
    const t = buildModel(doc, { images: false }).blocks.find((x) => x.kind === 'table')
    doc.destroy()
    expect(t?.kind === 'table' ? [t.rows.length, t.header] : null).toEqual([4, 1])
  })
})

describe('tables in HTML and Markdown (X2)', () => {
  it('HTML: tables with header rows, spans and borders when ruled; columns as CSS columns', () => {
    const html = modelToHtml(model('exportTables'), 'x')
    saveForInterop('x2-tables.html', new TextEncoder().encode(html))
    expect(html.match(/<table class="ruled">/g)).toHaveLength(3)
    expect(html.match(/<table class="plain">/g)).toHaveLength(1)
    expect(html).toContain('<th colspan="3"><strong>Q3</strong></th>')
    expect(html).toContain(
      '<thead><tr><th><strong>Item</strong></th><th><strong>Qty</strong></th><th><strong>Price</strong></th><th><strong>Total</strong></th></tr></thead>'
    )
    const cols = modelToHtml(model('exportColumns'), 'x')
    expect(cols).toContain('<div class="columns" style="column-count: 2">')
    expect(cols).toContain('<div class="columns" style="column-count: 3">')
    expect(cols.match(/<div class="columns"/g)?.length).toBe(cols.match(/<\/div>/g)?.length)
  })

  it('Markdown: pipe tables, the header row first', () => {
    const md = modelToMarkdown(model('exportTables'), 'x')
    expect(md).toContain(
      '| **Region** | **July** | **August** | **September** |\n| --- | --- | --- | --- |\n| North | 120 | 135 | 150 |'
    )
    expect(md).toContain('| **Item** | **Qty** | **Price** | **Total** |')
    expect(md).toContain('| **Region** | **Q3** |  |  |')
    expect(md.match(/^\| --- \|/gm)).toHaveLength(4)
  })
})
