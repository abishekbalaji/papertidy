import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { pdfString } from './builders'
import type { FixtureEntry, SecretSpec } from './manifest'

/**
 * Hidden content for Sanitize (M10): every place a secret can hide that
 * the page doesn't show, plus visible content that must survive.
 * Each secret is a distinct SECRET-…-11xx string.
 */

const LINES: [number, string, string][] = [
  // [user-space y, content operators before the text, text]
  [720, '0 g', 'Sanitize test document'],
  [700, '0 g', 'Visible paragraph stays.'],
  [680, '3 Tr', 'SECRET-INVISIBLE-1101'],
  [660, '1 1 1 rg', 'SECRET-WHITE-1102']
]

export function sanitizeFixture(mupdf: MupdfModule): {
  bytes: Uint8Array
  entry: Omit<FixtureEntry, 'file'>
} {
  const doc = new mupdf.PDFDocument()
  try {
    const s = (v: string): Mupdf.PDFObject => doc.newString(v)
    const n = (v: string): Mupdf.PDFObject => doc.newName(v)
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))

    // Layers: one off by default (holds secrets), one on.
    const hidden = doc.addObject({ Type: n('OCG'), Name: s('Hidden layer') })
    const visible = doc.addObject({ Type: n('OCG'), Name: s('Visible layer') })
    // A form drawn through Do, itself in the hidden layer.
    const layerForm = doc.addStream(`BT /F1 12 Tf 0 0 Td ${pdfString('SECRET-LAYERXO-1113')} Tj ET`, {
      Type: n('XObject'),
      Subtype: n('Form'),
      BBox: [0, -4, 300, 16],
      OC: hidden,
      Resources: { Font: { F1: font } }
    })

    const ops: string[] = []
    // Each line in q … Q: the text render mode (3 Tr) outlasts ET.
    for (const [y, pre, t] of LINES) ops.push(`q BT ${pre} /F1 12 Tf 72 ${y} Td ${pdfString(t)} Tj ET Q`)
    ops.push(
      // White text on a dark box: visible, must stay.
      '0.1 0.1 0.3 rg 70 630 220 20 re f',
      `BT 1 1 1 rg /F1 12 Tf 72 636 Td ${pdfString('VISIBLE-ON-DARK')} Tj ET`,
      // Off the page to the right.
      `BT 0 g /F1 12 Tf 700 600 Td ${pdfString('SECRET-OFFPAGE-1103')} Tj ET`,
      // Covered by an opaque box drawn after it.
      `BT 0 g /F1 12 Tf 72 600 Td ${pdfString('SECRET-COVERED-1104')} Tj ET`,
      '0 0 0 rg 68 594 200 22 re f',
      // Marked content in the hidden and the visible layer.
      `/OC /LayHidden BDC BT 0 g /F1 12 Tf 72 560 Td ${pdfString('SECRET-LAYER-1105')} Tj ET EMC`,
      `/OC /LayVisible BDC BT 0 g /F1 12 Tf 72 540 Td ${pdfString('VISIBLE-LAYER')} Tj ET EMC`,
      'q 1 0 0 1 300 560 cm /LayerForm Do Q',
      `BT 0 g /F1 12 Tf 72 500 Td ${pdfString('Links and a field follow.')} Tj ET`
    )
    const resources = doc.addObject({
      Font: { F1: font },
      Properties: { LayHidden: hidden, LayVisible: visible },
      XObject: { LayerForm: layerForm }
    })
    const page = doc.addPage([0, 0, 612, 792], 0, resources, ops.join('\n'))
    // Page-level script and private application data.
    page.put('AA', doc.addObject({ O: { S: n('JavaScript'), JS: s("app.alert('SECRET-JS-1115')") } }))
    page.put('PieceInfo', doc.addObject({ Illustrator: { Private: s('SECRET-PIECE-1116') } }))
    doc.insertPage(-1, page)

    const root = doc.getTrailer().get('Root')
    root.put(
      'OCProperties',
      doc.addObject({ OCGs: [hidden, visible], D: { Order: [hidden, visible], OFF: [hidden] } })
    )
    // Document scripts: a JavaScript name tree and an open action.
    root.put(
      'Names',
      doc.addObject({
        JavaScript: {
          Names: [s('init'), doc.addObject({ S: n('JavaScript'), JS: s("var s = 'SECRET-JS-1107'") })]
        }
      })
    )
    root.put('OpenAction', doc.addObject({ S: n('JavaScript'), JS: s("app.alert('SECRET-JS-1114')") }))
    // XMP and Info.
    root.put(
      'Metadata',
      doc.addStream(
        '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description dc:title="SECRET-XMP-1109" xmlns:dc="http://purl.org/dc/elements/1.1/"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
        { Type: n('Metadata'), Subtype: n('XML') }
      )
    )
    doc.setMetaData('info:Title', 'SECRET-INFO-1110')

    const p0 = doc.loadPage(0)
    // A link that runs JavaScript, and a web link that stays (page space: y down).
    p0.createLink([72, 302, 250, 322], 'https://example.com/js')
    p0.createLink([72, 332, 250, 352], 'https://example.com/stays')
    // The first link's action becomes a script.
    doc
      .findPage(0)
      .get('Annots')
      .get(0)
      .put('A', doc.addObject({ S: n('JavaScript'), JS: s("app.alert('SECRET-JS-1106')") }))
    // A note and a text field.
    const note = p0.createAnnotation('Text')
    note.setRect([400, 72, 420, 92])
    note.setContents('SECRET-NOTE-1111')
    note.update()
    const w = p0.createAnnotation('Widget')
    w.setRect([72, 372, 272, 392])
    const wo = w.getObject()
    wo.put('FT', n('Tx'))
    wo.put('T', s('secret_field'))
    wo.put('V', s('SECRET-FIELD-1112'))
    wo.put('DA', s('/Helv 10 Tf 0 g'))
    root.put(
      'AcroForm',
      doc.addObject({
        Fields: [wo],
        DA: s('/Helv 10 Tf 0 g'),
        DR: { Font: { Helv: doc.addSimpleFont(new mupdf.Font('Helvetica')) } }
      })
    )
    w.update()
    // An attachment.
    const when = new Date('2026-10-26T10:00:00Z')
    doc.insertEmbeddedFile(
      'secret-1108.txt',
      doc.addEmbeddedFile(
        'secret-1108.txt',
        'text/plain',
        new TextEncoder().encode('SECRET-ATTACH-1108'),
        when,
        when
      )
    )
    const bytes = doc.saveToBuffer('garbage,compress').asUint8Array().slice()

    const secrets: SecretSpec[] = [
      { text: 'SECRET-INVISIBLE-1101', kind: 'invisible-text', page: 0, rect: null },
      { text: 'SECRET-WHITE-1102', kind: 'hidden-text', page: 0, rect: null },
      { text: 'SECRET-OFFPAGE-1103', kind: 'off-page', page: 0, rect: null },
      { text: 'SECRET-COVERED-1104', kind: 'covered-text', page: 0, rect: null },
      { text: 'SECRET-LAYER-1105', kind: 'layer', page: 0, rect: null },
      { text: 'SECRET-LAYERXO-1113', kind: 'layer', page: 0, rect: null },
      { text: 'SECRET-JS-1106', kind: 'javascript', page: 0, rect: null },
      { text: 'SECRET-JS-1107', kind: 'javascript', page: null, rect: null },
      { text: 'SECRET-JS-1114', kind: 'javascript', page: null, rect: null },
      { text: 'SECRET-JS-1115', kind: 'javascript', page: 0, rect: null },
      { text: 'SECRET-ATTACH-1108', kind: 'attachment', page: null, rect: null },
      { text: 'secret-1108.txt', kind: 'attachment', page: null, rect: null },
      { text: 'SECRET-XMP-1109', kind: 'metadata', page: null, rect: null },
      { text: 'SECRET-INFO-1110', kind: 'metadata', page: null, rect: null },
      { text: 'SECRET-PIECE-1116', kind: 'metadata', page: 0, rect: null },
      { text: 'SECRET-NOTE-1111', kind: 'annotation', page: 0, rect: [400, 72, 420, 92] },
      { text: 'SECRET-FIELD-1112', kind: 'field', page: 0, rect: [72, 372, 272, 392] }
    ]
    return {
      bytes,
      entry: {
        description:
          'Hidden content for Sanitize (M10): invisible, white, off-page and covered text; a hidden layer (marked content and a form); scripts (name tree, open action, page and link actions); an attachment; XMP, Info and PieceInfo; a note; a field. Visible text, a visible layer and a web link stay.',
        pageCount: 1,
        textByPage: { 0: ['Visible paragraph stays.', 'VISIBLE-ON-DARK', 'VISIBLE-LAYER'] },
        secrets,
        expect: {
          visible: ['Sanitize test document', 'Visible paragraph stays.', 'VISIBLE-ON-DARK', 'VISIBLE-LAYER'],
          webLink: 'https://example.com/stays'
        }
      }
    }
  } finally {
    doc.destroy()
  }
}
