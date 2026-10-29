import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { pdfString } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Document structure (M16):
 * - `layers.pdf`: one page, four layers, each a coloured block with its name:
 *   "Base" on (red), "Notes" off by default (blue), "Print only" seen only
 *   when printing (green, through /Usage and the config's /AS), "Locked"
 *   on and locked (grey). Plus text outside any layer.
 * - `outline-styled.pdf`: four pages; bookmarks with colour and style, a
 *   nested pair, a named action (next page) and a web link.
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

/** Where each layer's block is, in MuPDF page space (Letter). */
export const LAYER_BLOCKS: Readonly<Record<string, Mupdf.Rect>> = {
  Base: [72, 120, 172, 170],
  Notes: [72, 200, 172, 250],
  'Print only': [72, 280, 172, 330],
  Locked: [72, 360, 172, 410]
}

function layers(mupdf: MupdfModule): Uint8Array {
  const doc = new mupdf.PDFDocument()
  try {
    const n = (v: string): Mupdf.PDFObject => doc.newName(v)
    const s = (v: string): Mupdf.PDFObject => doc.newString(v)
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const ocg = (name: string, extra: Record<string, unknown> = {}): Mupdf.PDFObject =>
      doc.addObject({ Type: n('OCG'), Name: s(name), ...extra })
    const base = ocg('Base')
    const notes = ocg('Notes')
    const printOnly = ocg('Print only', {
      Usage: { Print: { PrintState: n('ON') }, View: { ViewState: n('OFF') } }
    })
    const locked = ocg('Locked')
    const colours: [string, Mupdf.PDFObject, string][] = [
      ['Base', base, '1 0 0'],
      ['Notes', notes, '0 0 1'],
      ['Print only', printOnly, '0 0.6 0'],
      ['Locked', locked, '0.5 0.5 0.5']
    ]
    const ops = [`BT 0 g /F1 14 Tf 72 740 Td ${pdfString('Layers fixture: text outside any layer')} Tj ET`]
    const props: Record<string, Mupdf.PDFObject> = {}
    colours.forEach(([name, obj, rgb], i) => {
      const [x0, y0, x1, y1] = LAYER_BLOCKS[name] ?? [0, 0, 0, 0]
      const tag = `L${i}`
      props[tag] = obj
      ops.push(
        `/OC /${tag} BDC ${rgb} rg ${x0} ${792 - y1} ${x1 - x0} ${y1 - y0} re f`,
        `BT 0 g /F1 12 Tf ${x1 + 12} ${792 - y1 + 18} Td ${pdfString(`Layer: ${name}`)} Tj ET EMC`
      )
    })
    const resources = doc.addObject({ Font: { F1: font }, Properties: props })
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, resources, ops.join('\n')))
    doc
      .getTrailer()
      .get('Root')
      .put(
        'OCProperties',
        doc.addObject({
          OCGs: [base, notes, printOnly, locked],
          D: {
            Name: s('Default'),
            Order: [base, notes, printOnly, locked],
            OFF: [notes],
            Locked: [locked],
            AS: [
              { Event: n('View'), Category: [n('View')], OCGs: [printOnly] },
              { Event: n('Print'), Category: [n('Print')], OCGs: [printOnly] }
            ]
          }
        })
      )
    return doc.saveToBuffer('compress,garbage').asUint8Array().slice()
  } finally {
    doc.destroy()
  }
}

function styledOutline(mupdf: MupdfModule): Uint8Array {
  const doc = new mupdf.PDFDocument()
  try {
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const res = doc.addObject({ Font: { F1: font } })
    for (let i = 0; i < 4; i++)
      doc.insertPage(
        -1,
        doc.addPage(
          [0, 0, 612, 792],
          0,
          res,
          `BT /F1 24 Tf 72 700 Td ${pdfString(`Styled outline page ${i + 1}`)} Tj ET`
        )
      )
    const dest = (p: number): string => doc.formatLinkURI(new mupdf.LinkDestination(0, p, 'Fit'))
    const it = doc.outlineIterator()
    it.insert({ title: 'Intro', uri: dest(0), open: true })
    it.insert({ title: 'Chapter A', uri: dest(1), open: true })
    it.insert({ title: 'Next page', uri: dest(0), open: false })
    it.insert({ title: 'Web', uri: 'https://example.com/folio', open: false })
    it.prev()
    it.prev()
    it.prev()
    it.down()
    it.insert({ title: 'A.1', uri: dest(2), open: false })
    it.insert({ title: 'A.2', uri: dest(3), open: false })
    // Colour and style, and a named action, written as other apps do.
    const first = doc.getTrailer().get('Root').get('Outlines').get('First')
    first.put('C', [1, 0, 0])
    first.put('F', 3)
    const next = first.get('Next').get('Next')
    next.delete('Dest')
    const action = doc.newDictionary()
    action.put('S', doc.newName('Named'))
    action.put('N', doc.newName('NextPage'))
    next.put('A', action)
    return doc.saveToBuffer('compress,garbage').asUint8Array().slice()
  } finally {
    doc.destroy()
  }
}

export function structureFixtures(mupdf: MupdfModule): Fixture[] {
  return [
    {
      name: 'layers',
      file: 'layers.pdf',
      bytes: layers(mupdf),
      entry: {
        description:
          'Four layers: Base (on), Notes (off), Print only (print usage), Locked (on, locked) (M16)',
        pageCount: 1,
        expect: { layers: ['Base', 'Notes', 'Print only', 'Locked'] }
      }
    },
    {
      name: 'outlineStyled',
      file: 'outline-styled.pdf',
      bytes: styledOutline(mupdf),
      entry: {
        description: 'Bookmarks with colour and style, nesting, a named action and a web link (M16)',
        pageCount: 4,
        expect: { outline: ['Intro', 'Chapter A', ['A.1', 'A.2'], 'Next page', 'Web'] }
      }
    }
  ]
}
