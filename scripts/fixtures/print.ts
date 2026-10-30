import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { addWidget, DocBuilder, PdfName } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Printing (M17): `print-mix.pdf`, three page sizes and the things print
 * options act on.
 * - Page 1, Letter portrait: big text; a yellow highlight (printable); a
 *   note whose Print flag is off (never printed); a filled text field.
 * - Page 2, A4 landscape.
 * - Page 3, a 4 × 2.5 in card.
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

/** Where things are on page 1 (MuPDF page space). */
export const PRINT_MIX = {
  highlight: [72, 96, 300, 124] as Mupdf.Rect,
  note: [400, 300, 424, 324] as Mupdf.Rect,
  field: [72, 400, 300, 424] as Mupdf.Rect,
  fieldValue: 'FIELD VALUE'
} as const

export function printFixtures(mupdf: MupdfModule): Fixture[] {
  const b = new DocBuilder(mupdf)
  try {
    b.addTextPage(['Print mix page one', '', 'Highlighted words above, a form field below.'], {
      fontSize: 20
    })
    b.addTextPage(['Landscape A4 page two'], { width: 842, height: 595, fontSize: 20 })
    b.addTextPage(['Small card three'], { width: 288, height: 180, fontSize: 14 })
    const page = b.doc.loadPage(0)
    // A highlight over the first line (new annotations have the Print flag).
    const hl = page.createAnnotation('Highlight')
    const [x0, y0, x1, y1] = PRINT_MIX.highlight
    hl.setQuadPoints([[x0, y0, x1, y0, x0, y1, x1, y1]])
    hl.setColor([1, 1, 0])
    hl.update()
    // A note that must never print: its flags say so (no Print bit).
    const note = page.createAnnotation('Text')
    note.setRect(PRINT_MIX.note)
    note.setContents('Not for printing')
    note.setColor([1, 0, 0])
    note.setFlags(0)
    note.update()
    // A filled text field (printable, as widgets normally are).
    const field = addWidget(b, page, PRINT_MIX.field, {
      DA: '/Helv 14 Tf 0 g',
      FT: new PdfName('Tx'),
      T: 'printed',
      V: PRINT_MIX.fieldValue,
      F: 4
    })
    field.update()
    return [
      {
        name: 'printMix',
        file: 'print-mix.pdf',
        bytes: b.save(),
        entry: {
          description:
            'Letter portrait (highlight, a note without the Print flag, a filled field), A4 landscape, a 4 × 2.5 in card (M17)',
          pageCount: 3
        }
      }
    ]
  } finally {
    b.destroy()
  }
}
