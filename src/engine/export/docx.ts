import type { Block, ExportModel, Span, TableCell } from './model'
import { zip, type ZipEntry } from './zip'

/**
 * Word (.docx) from the export model (M14, D-037), experimental: the
 * title, headings (Word's own Heading styles, so they show in its
 * navigation pane), paragraphs with bold and italic, lists (as indented
 * paragraphs with their bullet or number), images inline, and a page break
 * between pages. Tables (X2, D-046) are Word tables with the PDF's column
 * widths, borders where the PDF had lines, merged cells and a header row
 * repeated on each page; page columns are sections with columns. No exact
 * positions.
 */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships'

/** XML text: escaped, without characters XML 1.0 forbids. */
function x(s: string): string {
  return Array.from(s, (c) => {
    const n = c.codePointAt(0) ?? 0
    return n < 0x20 && n !== 9 && n !== 10 && n !== 13 ? '' : c
  })
    .join('')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function runs(list: readonly Span[]): string {
  return list
    .map((s) => {
      const props = `${s.bold ? '<w:b/>' : ''}${s.italic ? '<w:i/>' : ''}`
      return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${x(s.text)}</w:t></w:r>`
    })
    .join('')
}

const para = (style: string | null, content: string, extra = ''): string =>
  `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : ''}${content}</w:p>`

/** Points to EMU (1 pt = 12 700 EMU); images at most 6.5 in wide. */
function extent(width: number, height: number): [number, number] {
  const s = Math.min(1, 468 / Math.max(1, width))
  return [Math.round(width * s * 12700), Math.round(height * s * 12700)]
}

function drawing(rid: string, id: number, width: number, height: number): string {
  const [cx, cy] = extent(width, height)
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
}

/** Points to twentieths of a point; the text column is 6.5 in (9360). */
const TEXT_WIDTH = 9360
const twips = (pt: number): number => Math.round(pt * 20)

const BORDER =
  '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>'

/** The cell a merged cell's covered position belongs to. */
function ownerOf(
  rows: readonly (readonly (TableCell | null)[])[],
  r: number,
  c: number
): [number, number] | null {
  for (let rr = r; rr >= 0; rr--)
    for (let cc = c; cc >= 0; cc--) {
      const cell = rows[rr]?.[cc]
      if (cell && rr + cell.rowSpan > r && cc + cell.colSpan > c) return [rr, cc]
    }
  return null
}

/** A Word table: fixed column widths (scaled to the text column if wider), merged cells, header rows. */
function table(b: Extract<Block, { kind: 'table' }>): string {
  const total = b.widths.reduce((a, w) => a + w, 0)
  const scale = Math.min(1, TEXT_WIDTH / Math.max(1, twips(total)))
  const cols = b.widths.map((w) => Math.max(200, Math.round(twips(w) * scale)))
  const width = (c: number, span: number): number => cols.slice(c, c + span).reduce((a, w) => a + w, 0)
  const out: string[] = [
    `<w:tbl><w:tblPr><w:tblW w:w="${cols.reduce((a, w) => a + w, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/>`,
    b.ruled ? `<w:tblBorders>${BORDER}</w:tblBorders>` : '',
    '<w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>',
    `<w:tblGrid>${cols.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`
  ]
  b.rows.forEach((row, r) => {
    out.push(`<w:tr>${r < b.header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}`)
    row.forEach((cell, c) => {
      if (cell) {
        const span = cell.colSpan > 1 ? `<w:gridSpan w:val="${cell.colSpan}"/>` : ''
        const merge = cell.rowSpan > 1 ? '<w:vMerge w:val="restart"/>' : ''
        out.push(
          `<w:tc><w:tcPr><w:tcW w:w="${width(c, cell.colSpan)}" w:type="dxa"/>${span}${merge}</w:tcPr>`,
          `${para(null, runs(cell.spans), '<w:spacing w:after="0"/>')}</w:tc>`
        )
        return
      }
      // Covered: only the first column of a cell merged from above needs a placeholder.
      const owner = ownerOf(b.rows, r, c)
      const o = owner ? b.rows[owner[0]]?.[owner[1]] : null
      if (!owner || !o || owner[1] !== c || owner[0] === r) return
      const span = o.colSpan > 1 ? `<w:gridSpan w:val="${o.colSpan}"/>` : ''
      out.push(
        `<w:tc><w:tcPr><w:tcW w:w="${width(c, o.colSpan)}" w:type="dxa"/>${span}<w:vMerge/></w:tcPr><w:p/></w:tc>`
      )
    })
    out.push('</w:tr>')
  })
  out.push('</w:tbl>')
  // Word joins tables that touch, and wants a paragraph after a table.
  return `${out.join('')}<w:p/>`
}

const PAGE =
  '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>'
/** A section's settings; every section starts in place (continuous): page breaks are their own. */
const section = (cols: number): string =>
  `<w:sectPr><w:type w:val="continuous"/>${PAGE}<w:cols w:num="${cols}" w:space="720"/></w:sectPr>`

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="52"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
</w:styles>`

export async function modelToDocx(model: ExportModel, fallbackTitle: string): Promise<Uint8Array> {
  const enc = new TextEncoder()
  const title = model.title ?? fallbackTitle
  const body: string[] = [para('Title', runs([{ text: title, bold: false, italic: false }]))]
  const media: ZipEntry[] = []
  const rels: string[] = [`<Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>`]
  let page = 0
  let columns = 1
  for (const b of model.blocks) {
    switch (b.kind) {
      case 'page':
        if (page > 0) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        page = b.number
        break
      case 'table':
        body.push(table(b))
        break
      case 'columns':
        // A section ends at a paragraph holding its settings; the next one starts in place.
        if (b.count !== columns) body.push(`<w:p><w:pPr>${section(columns)}</w:pPr></w:p>`)
        columns = b.count
        break
      case 'heading':
        body.push(para(`Heading${b.level}`, runs([{ text: b.text, bold: false, italic: false }])))
        break
      case 'paragraph':
        body.push(para(null, runs(b.spans)))
        break
      case 'list':
        b.items.forEach((it, i) => {
          const marker = b.ordered ? `${i + 1}.` : '•'
          body.push(
            para(
              null,
              runs([{ text: `${marker}\t`, bold: false, italic: false }, ...it]),
              '<w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs><w:ind w:left="720" w:hanging="360"/>'
            )
          )
        })
        break
      case 'image': {
        const n = media.length + 1
        const ext = b.mime === 'image/png' ? 'png' : 'jpeg'
        media.push({ name: `word/media/image${n}.${ext}`, data: b.data, compress: false })
        rels.push(`<Relationship Id="rIdImg${n}" Type="${R}/image" Target="media/image${n}.${ext}"/>`)
        body.push(para(null, drawing(`rIdImg${n}`, n, b.width, b.height)))
        break
      }
    }
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}"><w:body>${body.join('')}${section(columns)}</w:body></w:document>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title><dc:creator>PaperTidy</dc:creator></cp:coreProperties>`
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}">${rels.join('')}</Relationships>`
  return zip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes), compress: true },
    { name: '_rels/.rels', data: enc.encode(rootRels), compress: true },
    { name: 'docProps/core.xml', data: enc.encode(core), compress: true },
    { name: 'word/document.xml', data: enc.encode(document), compress: true },
    { name: 'word/styles.xml', data: enc.encode(STYLES), compress: true },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRels), compress: true },
    ...media
  ])
}
