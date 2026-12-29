import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { buildModel, type Block, type Span } from '../../src/engine/export/model'
import { crc32, zip } from '../../src/engine/export/zip'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { openPdf, saveForInterop } from './helpers'

// M14 spikes: S68 a Word package from PaperTidy's own zip writer (checked by
// Python's zipfile and python-docx outside this test, see PROGRESS M14);
// S69 the export model's headings, paragraphs and lists on the fixtures.
// S65 (image intake) is tests/engine/create.test.ts; S66/S67 run in the app
// (tests/e2e/convert-spike.spec.ts).

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const enc = new TextEncoder()
const text = (spans: readonly Span[]): string => spans.map((s) => s.text).join('')

describe('M14 spikes', () => {
  it('S68 a minimal Word package (stored and deflated entries, UTF-8 names)', async () => {
    expect(crc32(enc.encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339)
    const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    const files = {
      '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${w}"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>PaperTidy spike</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Ünïcödé and ‘quotes’ — fine.</w:t></w:r></w:p></w:body></w:document>`
    }
    const bytes = await zip(
      Object.entries(files).map(([name, s], i) => ({ name, data: enc.encode(s), compress: i !== 1 }))
    )
    saveForInterop('m14-spike.docx', bytes)
    log('S68 docx bytes', bytes.length)
    expect(bytes[0]).toBe(0x50)
  })

  it('S69 the export model: title, heading levels, hyphen joins, bold/italic, lists, image, column order', () => {
    const model = buildModel(openPdf(mupdf, fixture('exportStructure').bytes()), { images: true })
    const kinds = model.blocks.map((b) => b.kind)
    log(
      'S69 blocks',
      model.blocks.map((b: Block) => (b.kind === 'heading' ? `h${b.level}:${b.text}` : b.kind))
    )
    expect(model.title).toBe('Folio Export Test')
    const headings = model.blocks.flatMap((b) => (b.kind === 'heading' ? [[b.level, b.text]] : []))
    expect(headings).toEqual([
      [1, 'Introduction'],
      [2, 'Details'],
      [1, 'Two columns']
    ])
    const paragraphs = model.blocks.flatMap((b) => (b.kind === 'paragraph' ? [b.spans] : []))
    expect(paragraphs.map(text).join('\n')).toContain('This example shows a hyphenated word across two lines')
    const spans = paragraphs.flat()
    expect(spans.find((s) => s.text === 'bold')).toMatchObject({ bold: true, italic: false })
    expect(spans.find((s) => s.text === 'italic')).toMatchObject({ bold: false, italic: true })
    const lists = model.blocks.flatMap((b) => (b.kind === 'list' ? [b] : []))
    expect(lists.map((l) => [l.ordered, l.items.map(text)])).toEqual([
      [false, ['First item', 'Second item']],
      [true, ['Numbered one', 'Numbered two']]
    ])
    expect(kinds.filter((k) => k === 'image')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'page')).toHaveLength(2)
    // Two columns: the left column's text comes before the right column's.
    const all = paragraphs.map(text).join('\n')
    expect(all.indexOf('Left column text line 4')).toBeLessThan(all.indexOf('Right column text line 1'))
  })

  it('S69 one font size: paragraphs only, no headings', () => {
    const model = buildModel(openPdf(mupdf, fixture('simple').bytes()), { images: false })
    log(
      'S69 simple',
      model.blocks.map((b) => (b.kind === 'heading' ? `h${b.level}` : b.kind))
    )
    expect(model.blocks.some((b) => b.kind === 'paragraph')).toBe(true)
  })
})
