import type * as Mupdf from 'mupdf'
import { concatMatrix, IDENTITY, type Matrix } from './gstate'
import { pageResources, type PageContent } from './page-content'
import { parseContent, type Operand, type Operation, type PdfString } from './parse'
import { readPdfFont, type PdfFont } from './pdf-font'

/**
 * The text-state interpreter (X1, D-045, spike S87): runs a page's text
 * operators (PDF 32000 §9.3–9.4) to find where each glyph is drawn and which
 * bytes of which operation drew it, so a line can be rewritten in place.
 * Text state (Tc Tw Tz TL Tf Tr Ts) is graphics state: q/Q save it and it
 * outlives ET. Text inside form XObjects is found too, but isn't editable
 * (the form may be drawn elsewhere).
 */

export interface TextState {
  readonly fontRes: string
  readonly font: PdfFont | null
  /** Tf's size. */
  readonly size: number
  readonly tc: number
  readonly tw: number
  /** Tz / 100. */
  readonly th: number
  readonly tl: number
  readonly ts: number
  readonly tr: number
}

export interface ShownGlyph {
  readonly code: number
  /** Which string: the TJ array element (0 for Tj, ', "). */
  readonly element: number
  /** The code's first byte in that string. */
  readonly offset: number
  /** The text rendering matrix: glyph space at size 1 → user space (before the page transform). */
  readonly trm: Matrix
  /** How far the glyph moves the pen along the baseline, in text space (Tc, Tw and Tz included). */
  readonly advance: number
}

/** One text-showing operation (Tj, TJ, ', "). */
export interface TextShow {
  /** The operation's index in the page content (for text in a form: the form's Do). */
  readonly index: number
  readonly op: string
  /** In the page's own content, not inside a form. */
  readonly editable: boolean
  /** The index of the BT this operation is in. */
  readonly bt: number
  /** The state it was drawn with (after ' and " moved to the next line and set Tw/Tc). */
  readonly state: TextState
  readonly ctm: Matrix
  /** Tm when the operation started drawing. */
  readonly tm: Matrix
  /** Its glyphs; empty when they couldn't be placed (an unreadable font or an unknown width). */
  readonly glyphs: readonly ShownGlyph[]
  /** Every glyph was placed. */
  readonly placed: boolean
  /** How far it moved the pen, in text space (glyphs and TJ adjustments). */
  readonly width: number
}

const MAX_FORM_DEPTH = 8

const isNum = (o: Operand | undefined): o is number => typeof o === 'number'
const isStr = (o: Operand | undefined): o is PdfString =>
  !!o && typeof o === 'object' && !Array.isArray(o) && 'kind' in o && o.kind === 'string'
const nameOperand = (o: Operand | undefined): string | null =>
  o && typeof o === 'object' && !Array.isArray(o) && 'kind' in o && o.kind === 'name' ? o.name : null

const translate = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y]

/** How far `to` is along `from`'s baseline (to = translate(x, 0) × from), in text space. */
function textX(from: Matrix, to: Matrix): number {
  const a = from[0]
  const b = from[1]
  const n = a * a + b * b
  return n === 0 ? 0 : ((to[4] - from[4]) * a + (to[5] - from[5]) * b) / n
}

function matrixOf(o: Mupdf.PDFObject): Matrix {
  if (!o.isArray() || o.length !== 6) return IDENTITY
  return Array.from({ length: 6 }, (_, k) => o.get(k).asNumber()) as unknown as Matrix
}

/** The codes in a string, by the font's code length. */
function codes(bytes: Uint8Array, n: 1 | 2): { code: number; offset: number }[] {
  const out: { code: number; offset: number }[] = []
  for (let k = 0; k + n <= bytes.length; k += n)
    out.push({ code: n === 2 ? ((bytes[k] ?? 0) << 8) | (bytes[k + 1] ?? 0) : (bytes[k] ?? 0), offset: k })
  return out
}

/** Every text-showing operation on a page, in drawing order. */
export function textShows(doc: Mupdf.PDFDocument, pageIndex: number, pc: PageContent): TextShow[] {
  const out: TextShow[] = []
  const fonts = new Map<number, PdfFont>()

  const run = (
    ops: readonly Operation[],
    resources: Mupdf.PDFObject,
    start: Matrix,
    initial: TextState,
    top: number | null,
    depth: number,
    seen: ReadonlySet<number>
  ): void => {
    let ctm = start
    let ts: TextState = initial
    const stack: { ctm: Matrix; ts: TextState }[] = []
    let tm: Matrix = IDENTITY
    let tlm: Matrix = IDENTITY
    let bt = -1
    // Tm is unknown after a glyph whose width isn't: until the next line move.
    let lost = false

    const fontFor = (name: string): PdfFont | null => {
      const f = resources.get('Font', name)
      if (!f.isDictionary()) return null
      try {
        return readPdfFont(f, fonts)
      } catch {
        return null
      }
    }
    const nextLine = (tx: number, ty: number): void => {
      tlm = concatMatrix(translate(tx, ty), tlm)
      tm = tlm
      lost = false
    }

    const show = (op: Operation, index: number, items: readonly Operand[]): void => {
      const font = ts.font
      const glyphs: ShownGlyph[] = []
      const startTm = tm
      let placed = !lost && font !== null
      items.forEach((item, element) => {
        if (!placed || !font) return
        if (isNum(item)) {
          tm = concatMatrix(translate((-item / 1000) * ts.size * ts.th, 0), tm)
          return
        }
        if (!isStr(item)) return
        for (const { code, offset } of codes(item.bytes, font.codeBytes)) {
          const w0 = font.advance(code)
          if (w0 === null) {
            placed = false
            return
          }
          const trm = concatMatrix([ts.size * ts.th, 0, 0, ts.size, 0, ts.ts], concatMatrix(tm, ctm))
          const word = font.codeBytes === 1 && font.isSpace(code) ? ts.tw : 0
          const advance = (w0 * ts.size + ts.tc + word) * ts.th
          glyphs.push({ code, element, offset, trm, advance })
          tm = concatMatrix(translate(advance, 0), tm)
        }
      })
      if (!placed) lost = true
      out.push({
        index: top ?? index,
        op: op.op,
        editable: top === null,
        bt,
        state: ts,
        ctm,
        tm: startTm,
        glyphs: placed ? glyphs : [],
        placed,
        // Tm only moves along the baseline while showing.
        width: placed ? textX(startTm, tm) : 0
      })
    }

    ops.forEach((op, index) => {
      const a = op.operands
      switch (op.op) {
        case 'q':
          stack.push({ ctm, ts })
          break
        case 'Q': {
          const s = stack.pop()
          if (s) ({ ctm, ts } = s)
          break
        }
        case 'cm':
          if (a.length === 6 && a.every(isNum)) ctm = concatMatrix(a as unknown as Matrix, ctm)
          break
        case 'BT':
          tm = IDENTITY
          tlm = IDENTITY
          bt = top ?? index
          lost = false
          break
        case 'Tc':
          if (isNum(a[0])) ts = { ...ts, tc: a[0] }
          break
        case 'Tw':
          if (isNum(a[0])) ts = { ...ts, tw: a[0] }
          break
        case 'Tz':
          if (isNum(a[0])) ts = { ...ts, th: a[0] / 100 }
          break
        case 'TL':
          if (isNum(a[0])) ts = { ...ts, tl: a[0] }
          break
        case 'Ts':
          if (isNum(a[0])) ts = { ...ts, ts: a[0] }
          break
        case 'Tr':
          if (isNum(a[0])) ts = { ...ts, tr: a[0] }
          break
        case 'Tf': {
          const name = nameOperand(a[0])
          if (name !== null && isNum(a[1])) ts = { ...ts, fontRes: name, font: fontFor(name), size: a[1] }
          break
        }
        case 'Td':
          if (isNum(a[0]) && isNum(a[1])) nextLine(a[0], a[1])
          break
        case 'TD':
          if (isNum(a[0]) && isNum(a[1])) {
            ts = { ...ts, tl: -a[1] }
            nextLine(a[0], a[1])
          }
          break
        case 'Tm':
          if (a.length === 6 && a.every(isNum)) {
            tlm = a as unknown as Matrix
            tm = tlm
            lost = false
          }
          break
        case 'T*':
          nextLine(0, -ts.tl)
          break
        case 'Tj':
          show(op, index, a.slice(0, 1))
          break
        case 'TJ':
          if (Array.isArray(a[0])) show(op, index, a[0] as readonly Operand[])
          break
        case "'":
          nextLine(0, -ts.tl)
          show(op, index, a.slice(0, 1))
          break
        case '"':
          if (isNum(a[0]) && isNum(a[1])) ts = { ...ts, tw: a[0], tc: a[1] }
          nextLine(0, -ts.tl)
          show(op, index, a.slice(2, 3))
          break
        case 'Do': {
          if (depth >= MAX_FORM_DEPTH) break
          const name = nameOperand(a[0])
          const x = name === null ? null : resources.get('XObject', name)
          if (!x?.isStream() || x.get('Subtype').asName() !== 'Form') break
          const id = x.isIndirect() ? x.asIndirect() : -1
          if (seen.has(id)) break
          let formOps: Operation[]
          try {
            formOps = parseContent(x.readStream().asUint8Array())
          } catch {
            break
          }
          const formRes = x.get('Resources')
          run(
            formOps,
            formRes.isDictionary() ? formRes : resources,
            concatMatrix(matrixOf(x.get('Matrix')), ctm),
            ts,
            top ?? index,
            depth + 1,
            new Set([...seen, id])
          )
          break
        }
      }
    })
  }

  const initial: TextState = {
    fontRes: '',
    font: null,
    size: 0,
    tc: 0,
    tw: 0,
    th: 1,
    tl: 0,
    ts: 0,
    tr: 0
  }
  run(pc.ops, pageResources(doc, pageIndex), IDENTITY, initial, null, 0, new Set())
  return out
}

/** A glyph's origin in MuPDF page space (rotated, y down). */
export function glyphOrigin(g: ShownGlyph, pageTransform: Mupdf.Matrix): [number, number] {
  const m = concatMatrix(g.trm, pageTransform)
  return [m[4], m[5]]
}
