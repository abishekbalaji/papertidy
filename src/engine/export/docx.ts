import type { ExportModel, Span } from './model'
import { zip, type ZipEntry } from './zip'

/**
 * Word (.docx) from the export model (M14, D-037), experimental and low
 * fidelity: the title, headings (Word's own Heading styles, so they show
 * in its navigation pane), paragraphs with bold and italic, lists (as
 * indented paragraphs with their bullet or number), images inline, and a
 * page break between pages. No tables, columns or exact positions.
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
  for (const b of model.blocks) {
    switch (b.kind) {
      case 'page':
        if (page > 0) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        page = b.number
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
<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title><dc:creator>Folio</dc:creator></cp:coreProperties>`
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
