import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { pdfString } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Document properties (M13):
 * - `properties.pdf`: full Info and an XMP packet (with properties PaperTidy
 *   doesn't own, and one in attribute form), tagged, fonts embedded in a
 *   subset / embedded whole / not embedded / inside a form, and pages of
 *   Letter, A4 and A4 landscape.
 * - `linearized-flag.pdf`: a small file whose first object is a
 *   linearization dictionary (MuPDF can't write real linearized files).
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

export const PROPERTIES_INFO = {
  Title: 'Quarterly Report',
  Author: 'Jane Example',
  Subject: 'North region figures',
  Keywords: 'finance, quarterly; north',
  Creator: 'Folio fixtures',
  Producer: 'Folio fixtures (MuPDF)',
  CreationDate: "D:20260115093000+01'00'",
  ModDate: 'D:20260201120000Z'
} as const

const BOM = '\uFEFF'

const XMP = `<?xpacket begin="${BOM}" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Quarterly Report</rdf:li></rdf:Alt></dc:title>
   <dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator>
   <dc:format>application/pdf</dc:format>
  </rdf:Description>
  <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" pdf:Producer="Folio fixtures (MuPDF)" pdf:Keywords="finance, quarterly; north"/>
  <rdf:Description rdf:about="" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">
   <xmpRights:Marked>True</xmpRights:Marked>
   <photoshop:AuthorsPosition>Analyst</photoshop:AuthorsPosition>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`

/** Text in a Type 0 font: hex glyph ids from the font itself. */
function cidText(font: Mupdf.Font, s: string): string {
  let hex = ''
  for (const c of s) hex += font.encodeCharacter(c).toString(16).padStart(4, '0')
  return `<${hex}>`
}

function properties(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const n = (v: string): Mupdf.PDFObject => doc.newName(v)
    const helv = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    // Not embedded: a bare standard-14 font dictionary.
    const times = doc.addObject({ Type: n('Font'), Subtype: n('Type1'), BaseFont: n('Times-Roman') })
    // Embedded as a CID font, then subset (its name gets a ABCDEF+ prefix).
    const serifFont = new mupdf.Font('Times-Bold')
    const serif = doc.addFont(serifFont)
    const form = doc.addStream(`BT /F1 12 Tf 0 0 Td ${pdfString('Inside a form')} Tj ET`, {
      Type: n('XObject'),
      Subtype: n('Form'),
      BBox: [0, -4, 200, 16],
      Resources: { Font: { F1: helv } }
    })
    const page = (w: number, h: number, content: string, res: Record<string, unknown>): void => {
      doc.insertPage(-1, doc.addPage([0, 0, w, h], 0, doc.addObject(res), content))
    }
    page(
      612,
      792,
      `BT /F1 14 Tf 72 720 Td ${pdfString('Helvetica text')} Tj ET BT /F2 14 Tf 72 690 Td ${pdfString('Times text')} Tj ET`,
      {
        Font: { F1: helv, F2: times }
      }
    )
    page(612, 792, `BT /F3 14 Tf 72 720 Td ${cidText(serifFont, 'Bold serif')} Tj ET`, {
      Font: { F3: serif }
    })
    page(595, 842, 'q 1 0 0 1 72 700 cm /Fm Do Q', { XObject: { Fm: form } })
    page(842, 595, `BT /F1 14 Tf 72 500 Td ${pdfString('Landscape')} Tj ET`, { Font: { F1: helv } })
    doc.subsetFonts()

    const root = doc.getTrailer().get('Root')
    root.put('MarkInfo', doc.addObject({ Marked: true }))
    root.put('StructTreeRoot', doc.addObject({ Type: n('StructTreeRoot') }))
    root.put('Metadata', doc.addStream(XMP, { Type: n('Metadata'), Subtype: n('XML') }))
    const info = doc.addObject({})
    for (const [k, v] of Object.entries(PROPERTIES_INFO)) info.put(k, doc.newString(v))
    doc.getTrailer().put('Info', info)
    return {
      name: 'properties',
      file: 'properties.pdf',
      bytes: doc.saveToBuffer('compress').asUint8Array().slice(),
      entry: {
        description:
          'Full Info and XMP (with properties PaperTidy doesn’t own, one in attribute form), tagged; Helvetica (embedded by MuPDF), Times-Roman not embedded, Times-Bold embedded as a subset CID font, a font inside a form; Letter, Letter, A4, A4 landscape (M13)',
        pageCount: 4,
        expect: { info: PROPERTIES_INFO }
      }
    }
  } finally {
    doc.destroy()
  }
}

/** A minimal PDF whose first object is a linearization dictionary, with a correct xref. */
function linearizedFlag(): Fixture {
  const objects = [
    '<< /Linearized 1 /L 0 /H [0 0] /O 3 /E 0 /N 1 /T 0 >>',
    '<< /Type /Catalog /Pages 4 0 R >>',
    '<< /Type /Page /Parent 4 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'
  ]
  const content = '0 0 1 rg 72 600 200 100 re f'
  let out = '%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  offsets.push(out.length)
  out += `5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`
  const xref = out.length
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size 6 /Root 2 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return {
    name: 'linearizedFlag',
    file: 'linearized-flag.pdf',
    bytes: Uint8Array.from(out, (c) => c.charCodeAt(0)),
    entry: {
      description:
        'One page whose first object is a /Linearized dictionary (linearized-status detection, M13)',
      pageCount: 1
    }
  }
}

export function propertiesFixtures(mupdf: MupdfModule): Fixture[] {
  return [properties(mupdf), linearizedFlag()]
}
