import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import type { MupdfModule } from '../../src/engine/engine'
import { winAnsiByte } from '../../src/shared/text/fonts'
import { gradientPixmap } from './builders'
import type { FixtureEntry } from './manifest'

/**
 * Editing existing text in place (X1). Content streams are written by hand
 * so the text-state interpreter meets known structures:
 * - `text-edit-standard.pdf`: unembedded standard-14 fonts (WinAnsi), a
 *   coloured line, accents, a paragraph in one BT; a page rotated 90° and
 *   one with an offset CropBox.
 * - `text-edit-embedded.pdf`: Noto Sans embedded as a subset Type 0
 *   (Identity-H, ToUnicode), Greek in it, and Noto Serif as a simple
 *   embedded TrueType.
 * - `text-edit-mixed.pdf`: TJ kerning, several lines in one BT (T*, ', "),
 *   Tc/Tw/Tz/Ts, Tm scaled and rotated, cm, a line in a form XObject, a
 *   Type 3 font and a line with two fonts.
 * - `text-edit-overlap.pdf`: lines touching an image, a stroked rule, a
 *   filled panel and a line just above.
 */

type Fixture = { name: string; file: string; bytes: Uint8Array; entry: Omit<FixtureEntry, 'file'> }

/** A line the fixture holds, for the tests: page space is MuPDF's (top-left origin, y down). */
export interface TextEditLine {
  readonly page: number
  readonly text: string
  /** The font's BaseFont without a subset prefix. */
  readonly font: string
  readonly size: number
}

const NOTO = join(__dirname, '..', '..', 'node_modules', '@expo-google-fonts')
const notoBytes = (dir: string, file: string): Uint8Array =>
  new Uint8Array(readFileSync(join(NOTO, dir, file)))

/** A WinAnsi literal string; bytes past ASCII as octal escapes (content strings are written as Latin-1). */
function ansi(s: string): string {
  let out = '('
  for (const ch of s) {
    const b = winAnsiByte(ch)
    if (b === null) throw new Error(`fixture bug: ${ch} isn't WinAnsi`)
    if (ch === '(' || ch === ')' || ch === '\\') out += '\\' + ch
    else if (b < 0x20 || b > 0x7e) out += '\\' + b.toString(8).padStart(3, '0')
    else out += ch
  }
  return out + ')'
}

/** Glyph ids in hex for a Type 0 Identity-H font. */
function cid(font: Mupdf.Font, s: string): string {
  let hex = ''
  for (const ch of s) {
    const g = font.encodeCharacter(ch)
    if (g === 0) throw new Error(`fixture bug: no glyph for ${ch}`)
    hex += g.toString(16).padStart(4, '0')
  }
  return `<${hex}>`
}

function standard14(doc: Mupdf.PDFDocument, base: string): Mupdf.PDFObject {
  return doc.addObject({
    Type: doc.newName('Font'),
    Subtype: doc.newName('Type1'),
    BaseFont: doc.newName(base),
    Encoding: doc.newName('WinAnsiEncoding')
  })
}

function save(doc: Mupdf.PDFDocument): Uint8Array {
  return doc.saveToBuffer('compress').asUint8Array().slice()
}

function standard(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const res = doc.addObject({
      Font: {
        F1: standard14(doc, 'Helvetica'),
        F2: standard14(doc, 'Times-Roman'),
        F3: standard14(doc, 'Helvetica-Bold'),
        F4: standard14(doc, 'Courier')
      }
    })
    const content = [
      `BT /F1 12 Tf 72 720 Td ${ansi('Invoice number 1042')} Tj ET`,
      `BT /F2 14 Tf 72 690 Td ${ansi('Total due: $250.00')} Tj ET`,
      `BT /F3 18 Tf 72 650 Td ${ansi('Bold heading here')} Tj ET`,
      `BT 0 0.4 0.8 rg /F1 12 Tf 72 620 Td ${ansi('Coloured text line')} Tj ET`,
      `BT /F2 12 Tf 72 590 Td ${ansi('Café crème à la carte')} Tj ET`,
      `BT /F4 10 Tf 72 560 Td ${ansi('Monospaced 0123')} Tj ET`,
      // A paragraph: one BT, lines by T*.
      `BT /F1 11 Tf 15 TL 72 520 Td ${ansi('First paragraph line')} Tj T* ${ansi('Second paragraph line')} Tj T* ${ansi('Third paragraph line')} Tj ET`
    ].join('\n')
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, content))
    doc.insertPage(
      -1,
      doc.addPage([0, 0, 612, 792], 90, res, `BT /F1 14 Tf 72 700 Td ${ansi('On a rotated page')} Tj ET`)
    )
    const cropped = doc.addPage(
      [0, 0, 612, 792],
      0,
      res,
      `BT /F2 14 Tf 150 600 Td ${ansi('Inside an offset crop')} Tj ET`
    )
    cropped.put('CropBox', [100, 100, 500, 700])
    doc.insertPage(-1, cropped)
    const lines: TextEditLine[] = [
      { page: 0, text: 'Invoice number 1042', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Total due: $250.00', font: 'Times-Roman', size: 14 },
      { page: 0, text: 'Bold heading here', font: 'Helvetica-Bold', size: 18 },
      { page: 0, text: 'Coloured text line', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Café crème à la carte', font: 'Times-Roman', size: 12 },
      { page: 0, text: 'Monospaced 0123', font: 'Courier', size: 10 },
      { page: 0, text: 'First paragraph line', font: 'Helvetica', size: 11 },
      { page: 0, text: 'Second paragraph line', font: 'Helvetica', size: 11 },
      { page: 0, text: 'Third paragraph line', font: 'Helvetica', size: 11 },
      { page: 1, text: 'On a rotated page', font: 'Helvetica', size: 14 },
      { page: 2, text: 'Inside an offset crop', font: 'Times-Roman', size: 14 }
    ]
    return {
      name: 'textEditStandard',
      file: 'text-edit-standard.pdf',
      bytes: save(doc),
      entry: {
        description:
          'Unembedded standard-14 fonts (WinAnsi): lines in Helvetica, Times, Helvetica-Bold, Courier, a coloured line, accents, a three-line paragraph in one BT; page 2 rotated 90°, page 3 with an offset CropBox (X1)',
        pageCount: 3,
        textByPage: { 0: ['Invoice number 1042', 'Café crème'], 1: ['On a rotated page'] },
        expect: { lines }
      }
    }
  } finally {
    doc.destroy()
  }
}

function embedded(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const sans = new mupdf.Font('NotoSans', notoBytes('noto-sans', '400Regular/NotoSans_400Regular.ttf'))
    const serif = new mupdf.Font('NotoSerif', notoBytes('noto-serif', '400Regular/NotoSerif_400Regular.ttf'))
    const res = doc.addObject({
      Font: { F1: doc.addFont(sans), F2: doc.addSimpleFont(serif, 'Latin') }
    })
    const content = [
      `BT /F1 12 Tf 72 720 Td ${cid(sans, 'Embedded Noto line')} Tj ET`,
      `BT /F1 12 Tf 72 700 Td ${cid(sans, 'Subset keeps only these glyphs')} Tj ET`,
      `BT /F1 12 Tf 72 680 Td ${cid(sans, 'Ελληνικά κείμενο')} Tj ET`,
      `BT /F2 13 Tf 72 640 Td ${ansi('Simple embedded serif')} Tj ET`
    ].join('\n')
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, content))
    // The fonts get ABCDEF+ names and keep only the glyphs used.
    doc.subsetFonts()
    const lines: TextEditLine[] = [
      { page: 0, text: 'Embedded Noto line', font: 'NotoSans', size: 12 },
      { page: 0, text: 'Subset keeps only these glyphs', font: 'NotoSans', size: 12 },
      { page: 0, text: 'Ελληνικά κείμενο', font: 'NotoSans', size: 12 },
      { page: 0, text: 'Simple embedded serif', font: 'NotoSerif', size: 13 }
    ]
    return {
      name: 'textEditEmbedded',
      file: 'text-edit-embedded.pdf',
      bytes: save(doc),
      entry: {
        description:
          'Noto Sans embedded as a subset Type 0 font (Identity-H, ToUnicode) with Latin and Greek lines; Noto Serif as a subset simple TrueType (X1)',
        pageCount: 1,
        textByPage: { 0: ['Embedded Noto line', 'Ελληνικά'] },
        expect: { lines }
      }
    }
  } finally {
    doc.destroy()
  }
}

function mixed(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const n = (v: string): Mupdf.PDFObject => doc.newName(v)
    const helv = standard14(doc, 'Helvetica')
    const times = standard14(doc, 'Times-Roman')
    // Type 3: 'a' and 'b' as boxes, named so the text extracts.
    const box = (w: number, h: number): Mupdf.PDFObject =>
      doc.addStream(`${w} 0 0 0 ${w} ${h} d1 0 0 ${w - 50} ${h} re f`, {})
    const type3 = doc.addObject({
      Type: n('Font'),
      Subtype: n('Type3'),
      FontBBox: [0, 0, 600, 700],
      FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
      CharProcs: { a: box(500, 500), b: box(600, 700) },
      Encoding: { Type: n('Encoding'), Differences: [97, n('a'), n('b')] },
      FirstChar: 97,
      LastChar: 98,
      Widths: [500, 600],
      Resources: {}
    })
    const form = doc.addStream(`BT /F1 12 Tf 0 0 Td ${ansi('Text in a form')} Tj ET`, {
      Type: n('XObject'),
      Subtype: n('Form'),
      BBox: [0, -4, 200, 16],
      Resources: { Font: { F1: helv } }
    })
    const res = doc.addObject({ Font: { F1: helv, F2: times, F3: type3 }, XObject: { Fm: form } })
    const content = [
      `BT /F1 12 Tf 72 720 Td [${ansi('W')} 120 ${ansi('ave')} -250 ${ansi('kerned')}] TJ ET`,
      // T*, ' and " in one BT (" sets Tw and Tc, which outlive ET: in q/Q).
      `q BT /F1 12 Tf 14 TL 72 690 Td ${ansi('Line one')} Tj T* ${ansi('Line two')} Tj ${ansi('Line three')} ' 1 0.5 ${ansi('Line four')} " ET Q`,
      // Text state outlives ET (it's graphics state): each in its own q/Q.
      `q BT /F1 12 Tf 1.5 Tc 4 Tw 72 610 Td ${ansi('Spaced out words')} Tj ET Q`,
      `q BT /F1 12 Tf 80 Tz 72 590 Td ${ansi('Condensed by Tz')} Tj ET Q`,
      `q BT /F1 12 Tf 3 Ts 72 570 Td ${ansi('Raised by Ts')} Tj ET Q`,
      `BT /F1 1 Tf 18 0 0 18 72 540 Tm ${ansi('Scaled by Tm')} Tj ET`,
      `BT /F1 12 Tf 0.7071 0.7071 -0.7071 0.7071 380 380 Tm ${ansi('Rotated forty-five')} Tj ET`,
      `q 1 0 0 1 40 -20 cm BT /F2 12 Tf 72 500 Td ${ansi('Moved by cm')} Tj ET Q`,
      `q 1 0 0 1 72 450 cm /Fm Do Q`,
      `BT /F3 12 Tf 72 420 Td (abba) Tj ET`,
      `BT /F1 12 Tf 72 390 Td ${ansi('Mixed ')} Tj /F2 12 Tf ${ansi('fonts here')} Tj ET`
    ].join('\n')
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, content))
    const lines: TextEditLine[] = [
      { page: 0, text: 'Wave kerned', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Line one', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Line two', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Line three', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Line four', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Spaced out words', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Condensed by Tz', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Raised by Ts', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Scaled by Tm', font: 'Helvetica', size: 18 },
      { page: 0, text: 'Rotated forty-five', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Moved by cm', font: 'Times-Roman', size: 12 },
      { page: 0, text: 'Text in a form', font: 'Helvetica', size: 12 },
      { page: 0, text: 'abba', font: 'Type3', size: 12 },
      { page: 0, text: 'Mixed fonts here', font: 'Helvetica', size: 12 }
    ]
    return {
      name: 'textEditMixed',
      file: 'text-edit-mixed.pdf',
      bytes: save(doc),
      entry: {
        description:
          'Text structures: TJ kerning, four lines in one BT (T*, \', "), Tc/Tw, Tz, Ts, Tm scaled and rotated 45°, cm, a line in a form XObject, a Type 3 font, a line in two fonts (X1)',
        pageCount: 1,
        textByPage: { 0: ['Line four', 'Scaled by Tm'] },
        expect: { lines }
      }
    }
  } finally {
    doc.destroy()
  }
}

function overlap(mupdf: MupdfModule): Fixture {
  const doc = new mupdf.PDFDocument()
  try {
    const pm = gradientPixmap(mupdf, 64, 64)
    const image = doc.addImage(new mupdf.Image(pm))
    const res = doc.addObject({
      Font: { F1: standard14(doc, 'Helvetica') },
      XObject: { Im0: image }
    })
    const content = [
      // An image whose left edge runs under the line's end.
      `q 120 0 0 60 200 690 cm /Im0 Do Q`,
      `BT /F1 14 Tf 72 710 Td ${ansi('Touching the picture')} Tj ET`,
      // A rule just under the baseline.
      `q 0 0 0 RG 1 w 72 588 m 300 588 l S Q`,
      `BT /F1 14 Tf 72 590 Td ${ansi('Underlined by a rule')} Tj ET`,
      // A filled panel behind a line.
      `q 0.9 0.9 0.6 rg 66 495 240 26 re f Q`,
      `BT /F1 14 Tf 72 502 Td ${ansi('On a coloured panel')} Tj ET`,
      // Two lines 13 pt apart at 12 pt: their boxes touch.
      `BT /F1 12 Tf 72 420 Td ${ansi('Upper close line')} Tj ET`,
      `BT /F1 12 Tf 72 407 Td ${ansi('Lower close line')} Tj ET`
    ].join('\n')
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, res, content))
    const lines: TextEditLine[] = [
      { page: 0, text: 'Touching the picture', font: 'Helvetica', size: 14 },
      { page: 0, text: 'Underlined by a rule', font: 'Helvetica', size: 14 },
      { page: 0, text: 'On a coloured panel', font: 'Helvetica', size: 14 },
      { page: 0, text: 'Upper close line', font: 'Helvetica', size: 12 },
      { page: 0, text: 'Lower close line', font: 'Helvetica', size: 12 }
    ]
    return {
      name: 'textEditOverlap',
      file: 'text-edit-overlap.pdf',
      bytes: save(doc),
      entry: {
        description:
          'Lines touching an image, a stroked rule under a baseline, a filled panel, and two lines whose boxes touch (X1)',
        pageCount: 1,
        textByPage: { 0: ['Touching the picture', 'Lower close line'] },
        expect: {
          lines,
          // MuPDF page space (y down).
          imageRect: [200, 42, 320, 102],
          ruleY: 204,
          panelRect: [66, 271, 306, 297]
        }
      }
    }
  } finally {
    doc.destroy()
  }
}

export function textEditFixtures(mupdf: MupdfModule): Fixture[] {
  return [standard(mupdf), embedded(mupdf), mixed(mupdf), overlap(mupdf)]
}
