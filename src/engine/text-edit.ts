import type * as Mupdf from 'mupdf'
import type { TextLineInfo } from '../shared/engine-types'
import type { FontRef } from '../shared/fonts'
import { FIRST_BASELINE, LINE_HEIGHT } from '../shared/text-layout'
import { mupdfModule } from './annotations'
import { addTextBoxWith } from './content-objects'
import { concatMatrix, invertMatrix, transformPoint, type Matrix } from './content/gstate'
import { readPageContent, writePageContent, type PageContent } from './content/page-content'
import type { Operand, PdfString } from './content/parse'
import type { PdfFont } from './content/pdf-font'
import { glyphOrigin, textShows, type ShownGlyph, type TextShow } from './content/text-state'
import { operandText, text as bytesOf } from './content/write'
import { loadFont } from './fonts'
import { keepingLinks } from './redact'

/**
 * Editing existing text (X1, D-045), one line at a time. A line of MuPDF's
 * structured text is matched glyph by glyph to the operations that drew it
 * (the text-state interpreter, S87). When one run of operations in one BT
 * drew exactly that line, in one readable font and style, the line is
 * rewritten in place in that font (S88): the new codes in a TJ that ends
 * with the pen where the old text left it, so what follows doesn't move.
 * Otherwise it is replaced (S89): its glyphs are removed by text-only
 * redaction (images and vector art untouched) and the new text is added as
 * a PaperTidy text box on the same baseline in the closest font.
 */

const MATCH = 0.5
/** The longest line Edit Text takes. */
export const MAX_LINE = 2000

type Point = readonly [number, number]

interface LineChar {
  readonly c: string
  readonly origin: Point
  readonly quad: Mupdf.Quad
}

export interface StextLine {
  readonly text: string
  readonly chars: readonly LineChar[]
  readonly bbox: readonly [number, number, number, number]
  readonly dir: Point
  readonly wmode: number
  readonly size: number
  readonly color: readonly [number, number, number]
  readonly font: TextLineInfo['font']
}

const subsetless = (name: string): string => name.replace(/^[A-Z]{6}\+/, '')

/** The page's lines as MuPDF's structured text has them (synthesized spaces included). */
export function stextLines(page: Mupdf.Page): StextLine[] {
  const st = page.toStructuredText('preserve-whitespace')
  const out: StextLine[] = []
  type Building = {
    bbox: Mupdf.Rect
    dir: Point
    wmode: number
    chars: LineChar[]
    first: { font: Mupdf.Font; size: number; color: number[] } | null
  }
  let cur: Building | null = null
  try {
    st.walk({
      beginLine(bbox, wmode, dir) {
        cur = { bbox, dir: [dir[0], dir[1]], wmode, chars: [], first: null }
      },
      onChar(c, origin, font, size, quad, color) {
        if (!cur) return
        cur.chars.push({ c, origin: [origin[0], origin[1]], quad })
        if (!cur.first && c.trim() !== '') cur.first = { font, size, color: [...color] }
      },
      endLine() {
        const l: Building | null = cur
        cur = null
        if (!l?.first || l.chars.length === 0) return
        const f = l.first.font
        const [r = 0, g = 0, b = 0] = l.first.color
        out.push({
          text: l.chars.map((ch) => ch.c).join(''),
          chars: l.chars,
          bbox: [l.bbox[0], l.bbox[1], l.bbox[2], l.bbox[3]],
          dir: l.dir,
          wmode: l.wmode,
          size: l.first.size,
          color: [r, g, b],
          font: {
            name: subsetless(f.getName()),
            bold: f.isBold(),
            italic: f.isItalic(),
            serif: f.isSerif(),
            mono: f.isMono()
          }
        })
      }
    })
  } finally {
    st.destroy()
  }
  return out
}

/** The line under a page-space point (the smallest, when lines overlap). */
export function lineAt(lines: readonly StextLine[], x: number, y: number): StextLine | null {
  let best: StextLine | null = null
  let area = Infinity
  for (const l of lines) {
    const [x0, y0, x1, y1] = l.bbox
    if (x < x0 - 1 || x > x1 + 1 || y < y0 - 1 || y > y1 + 1) continue
    const a = (x1 - x0) * (y1 - y0)
    if (a < area) {
      best = l
      area = a
    }
  }
  return best
}

/** A line found again: the same text, its box where it was. */
export function findLine(
  lines: readonly StextLine[],
  bbox: readonly [number, number, number, number],
  text: string
): StextLine | null {
  const close = (a: readonly number[], b: readonly number[]): boolean =>
    a.every((v, k) => Math.abs(v - (b[k] ?? 0)) < 1)
  return lines.find((l) => l.text === text && close(l.bbox, bbox)) ?? null
}

// --- which characters a font can draw ----------------------------------------

const inkCache = new WeakMap<Mupdf.PDFDocument, Map<number, Set<string>>>()
/** More codes than this aren't tested (a big CJK font): only what the page already shows counts. */
const MAX_INK_TEST = 4000

function encodeCodes(font: PdfFont, codes: readonly number[]): string {
  if (font.codeBytes === 2) return `<${codes.map((c) => c.toString(16).padStart(4, '0')).join('')}>`
  return operandText({ kind: 'string', bytes: Uint8Array.from(codes), hex: false })
}

/**
 * The characters `font` can show in place. An embedded font may be a subset
 * (or simply lack a glyph its encoding names), so each candidate is drawn
 * with the document's own font program and kept only if it leaves ink.
 * Whitespace counts when the font has a code for it.
 */
function drawable(doc: Mupdf.PDFDocument, fontObj: Mupdf.PDFObject, font: PdfFont): Set<string> {
  const id = fontObj.isIndirect() ? fontObj.asIndirect() : -1
  let perDoc = inkCache.get(doc)
  const hit = id >= 0 ? perDoc?.get(id) : undefined
  if (hit) return hit
  const candidates = font.available()
  const out = new Set<string>()
  const visible: { ch: string; code: number }[] = []
  for (const ch of candidates) {
    const code = font.codeFor(ch)
    if (code === null) continue
    if (ch.trim() === '' || !font.embedded) out.add(ch)
    else visible.push({ ch, code })
  }
  if (visible.length > 0 && visible.length <= MAX_INK_TEST) {
    const M = mupdfModule()
    const scratch = new M.PDFDocument()
    try {
      const f = scratch.graftObject(fontObj)
      const CELL = 48
      const cols = 40
      const rows = Math.ceil(visible.length / cols)
      const ops: string[] = []
      visible.forEach((v, k) => {
        const x = (k % cols) * CELL
        const y = (rows - 1 - Math.floor(k / cols)) * CELL
        // Clipped to its cell, so a wide glyph can't ink its neighbour's.
        ops.push(
          `q ${x + 1} ${y + 1} ${CELL - 2} ${CELL - 2} re W n BT /F 16 Tf ${x + 12} ${y + 16} Td ${encodeCodes(font, [v.code])} Tj ET Q`
        )
      })
      scratch.insertPage(
        -1,
        scratch.addPage(
          [0, 0, cols * CELL, rows * CELL],
          0,
          scratch.addObject({ Font: { F: f } }),
          ops.join('\n')
        )
      )
      const page = scratch.loadPage(0)
      const pm = page.toPixmap(M.Matrix.identity, M.ColorSpace.DeviceGray, false)
      try {
        const w = pm.getWidth()
        const px = pm.getPixels()
        visible.forEach((v, k) => {
          const cx = (k % cols) * CELL
          const cy = Math.floor(k / cols) * CELL
          let ink = false
          for (let yy = cy; yy < cy + CELL && !ink; yy++)
            for (let xx = cx; xx < cx + CELL; xx++)
              if ((px[yy * w + xx] ?? 255) < 200) {
                ink = true
                break
              }
          if (ink) out.add(v.ch)
        })
      } finally {
        pm.destroy()
        page.destroy()
      }
    } finally {
      scratch.destroy()
    }
  }
  if (id >= 0) {
    perDoc ??= new Map()
    perDoc.set(id, out)
    inkCache.set(doc, perDoc)
  }
  return out
}

// --- matching a line to its operations -----------------------------------------

export interface InPlace {
  readonly pc: PageContent
  /** The operations that drew the line, in order. */
  readonly shows: readonly TextShow[]
  readonly font: PdfFont
  readonly chars: ReadonlySet<string>
}

export interface Verdict {
  readonly inPlace: InPlace | null
  readonly reason: string | null
}

const LINE_MOVES = new Set(['Td', 'TD', 'Tm', 'T*'])
/** What may come between a line's own operations: line moves and text state that leaves the style as it was. */
const BETWEEN = new Set([...LINE_MOVES, 'Tj', 'TJ', "'", '"', 'Tc', 'Tw', 'Tz', 'TL', 'Tf', 'Ts', 'Tr'])

const sameState = (a: TextShow, b: TextShow): boolean =>
  a.state.fontRes === b.state.fontRes &&
  a.state.size === b.state.size &&
  a.state.tc === b.state.tc &&
  a.state.tw === b.state.tw &&
  a.state.th === b.state.th &&
  a.state.ts === b.state.ts &&
  a.state.tr === b.state.tr &&
  a.ctm.every((v, k) => v === b.ctm[k])

/** Whether (and how) a line can be edited in place; the reason when it can't. */
export function verdict(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  page: Mupdf.PDFPage,
  line: StextLine
): Verdict {
  const no = (reason: string): Verdict => ({ inPlace: null, reason })
  if (line.wmode !== 0) return no('Vertical text')
  let pc: PageContent
  try {
    pc = readPageContent(doc, pageIndex)
  } catch {
    return no('PaperTidy can’t read this page’s content')
  }
  const shows = textShows(doc, pageIndex, pc)
  const tm = page.getTransform()
  const glyphs = shows.flatMap((s, si) =>
    s.glyphs.map((g, gi) => ({
      si,
      gi,
      at: glyphOrigin(g, tm),
      // Where its advance ends (glyph space at size 1 runs size × Tz per text-space unit).
      end: glyphEnd(g, tm, s.state.size * s.state.th),
      used: false
    }))
  )
  // Each character to the glyph that drew it.
  const used = new Map<number, Set<number>>()
  let prev: { at: Point; end: Point } | null = null
  for (const ch of line.chars) {
    let best: (typeof glyphs)[number] | null = null
    let bestD = MATCH
    for (const g of glyphs) {
      if (g.used) continue
      const d = Math.hypot(g.at[0] - ch.origin[0], g.at[1] - ch.origin[1])
      if (d <= bestD) {
        best = g
        bestD = d
      }
    }
    if (best) {
      best.used = true
      const set = used.get(best.si) ?? new Set<number>()
      set.add(best.gi)
      used.set(best.si, set)
      prev = best
    } else if (ch.c.trim() !== '') {
      // A ligature's later letters: placed within its advance (structured text splits its box between them).
      const lig = prev !== null && within(ch.origin, prev.at, prev.end)
      if (!lig) {
        const unplaced = shows.some((s) => !s.placed)
        return no(
          unplaced
            ? (shows.find((s) => !s.placed)?.state.font?.reason ??
                'PaperTidy can’t tell where some of this text is drawn')
            : 'PaperTidy can’t tell where some of this text is drawn'
        )
      }
    }
  }
  const mine = [...used.keys()].sort((a, b) => a - b)
  const own = mine.map((si) => shows[si]).filter((s): s is TextShow => s !== undefined)
  const first = own[0]
  if (!first) return no('PaperTidy can’t tell where this text is drawn')
  if (own.some((s) => !s.editable)) return no('The text is inside a form (drawing that may be shared)')
  const font = first.state.font
  if (!font) return no('The text’s font is missing')
  if (!font.readable) return no(font.reason ?? 'PaperTidy can’t read this font')
  // The run: consecutive operations, in one BT, nothing else drawn between them.
  for (let k = 1; k < mine.length; k++)
    if ((mine[k] ?? 0) !== (mine[k - 1] ?? 0) + 1) return no('Other text is drawn in the middle of the line')
  if (own.some((s) => s.bt !== first.bt)) return no('The line is drawn in pieces')
  if (own.some((s) => !sameState(s, first))) return no('The line mixes fonts or styles')
  const last = own[own.length - 1] ?? first
  for (let i = first.index + 1; i < last.index; i++) {
    const op = pc.ops[i]?.op ?? ''
    if (!BETWEEN.has(op)) return no('Other drawing happens in the middle of the line')
  }
  // Every glyph of those operations is in this line (a space the line doesn't list may go
  // too; a glyph whose character is unknown may not).
  for (const [k, si] of mine.entries()) {
    const s = own[k]
    const got = used.get(si)
    if (!s || !got) continue
    for (const [gi, g] of s.glyphs.entries())
      if (!got.has(gi) && (font.unicode(g.code)?.trim() ?? 'unknown') !== '')
        return no('The same operation draws other text too')
  }
  const fontObj = fontObject(doc, pageIndex, first)
  if (!fontObj) return no('The text’s font is missing')
  const chars = drawable(doc, fontObj, font)
  return { inPlace: { pc, shows: own, font, chars }, reason: null }
}

/** The end of a glyph's advance, in page space. */
function glyphEnd(g: ShownGlyph, pageTransform: Mupdf.Matrix, unit: number): Point {
  const m = concatMatrix(g.trm, pageTransform)
  return unit === 0 ? [m[4], m[5]] : transformPoint(m, g.advance / unit, 0)
}

/** `p` lies on the segment from `a` to `b` (past `a`, within MATCH of it). */
function within(p: Point, a: Point, b: Point): boolean {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const n = dx * dx + dy * dy
  if (n === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]) < MATCH
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / n
  if (t <= 0 || t >= 1) return false
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]) < MATCH
}

function fontObject(doc: Mupdf.PDFDocument, pageIndex: number, s: TextShow): Mupdf.PDFObject | null {
  const f = doc.findPage(pageIndex).getInheritable('Resources').get('Font', s.state.fontRes)
  return f.isDictionary() ? f : null
}

// --- writing ---------------------------------------------------------------------------

const fmt = (v: number): string => operandText(Math.round(v * 1000) / 1000)

/** `text` as TJ items in `font`: strings of codes, and a quarter-em gap for a space the font can't show. */
function encodeLine(
  font: PdfFont,
  chars: ReadonlySet<string>,
  text: string
): { items: string[]; codes: number[][] } {
  const items: string[] = []
  const codes: number[][] = []
  let run: number[] = []
  const flush = (): void => {
    if (run.length === 0) return
    items.push(encodeCodes(font, run))
    codes.push(run)
    run = []
  }
  for (const ch of text) {
    const code = chars.has(ch) ? font.codeFor(ch) : null
    if (code !== null) run.push(code)
    else if (ch === ' ') {
      flush()
      items.push('-250')
      codes.push([])
    } else throw new Error(`The font can’t show ${ch}`)
  }
  flush()
  return { items, codes }
}

/** What an operation does besides drawing: ' moves to the next line; " also sets Tw and Tc. */
function sideEffects(pc: PageContent, s: TextShow): string {
  const op = pc.ops[s.index]
  if (!op) return ''
  if (op.op === "'") return 'T*'
  if (op.op === '"') return `${operandText(op.operands[0] ?? 0)} Tw ${operandText(op.operands[1] ?? 0)} Tc T*`
  return ''
}

/** TJ's leading adjustments (before its first string), kept so the new text starts where the old did. */
function leading(pc: PageContent, s: TextShow): number[] {
  const op = pc.ops[s.index]
  if (op?.op !== 'TJ' || !Array.isArray(op.operands[0])) return []
  const out: number[] = []
  for (const item of op.operands[0] as readonly Operand[]) {
    if (typeof item === 'number') out.push(item)
    else if ((item as PdfString | null)?.kind === 'string') break
  }
  return out
}

/** Rewrites the line's operations to draw `text` in their own font. */
export function writeInPlace(doc: Mupdf.PDFDocument, pageIndex: number, v: InPlace, text: string): void {
  const { pc, shows, font } = v
  const first = shows[0]
  if (!first) return
  const st = first.state
  const unit = st.size * st.th
  const { items, codes } = encodeLine(font, v.chars, text)
  // The new text's advance along the baseline (text space).
  let advance = 0
  for (const run of codes) {
    if (run.length === 0) advance += 0.25 * unit
    for (const code of run) {
      const word = font.isSpace(code) ? st.tw : 0
      advance += ((font.advance(code) ?? 0) * st.size + st.tc + word) * st.th
    }
  }
  const lead = leading(pc, first)
  const leadAdvance = lead.reduce((sum, n) => sum - (n / 1000) * unit, 0)
  // Where the pen must end: since the last line move, the old operations moved it by `was`.
  let lastMove = 0
  for (let j = 1; j < shows.length; j++) {
    const s = shows[j]
    const before = shows[j - 1]
    if (!s || !before) continue
    const moved =
      s.op === "'" ||
      s.op === '"' ||
      pc.ops.slice(before.index + 1, s.index).some((op) => LINE_MOVES.has(op.op))
    if (moved) lastMove = j
  }
  const was = shows.slice(lastMove).reduce((sum, s) => sum + s.width, 0)
  const now = lastMove === 0 ? leadAdvance + advance : 0
  const rest = was - now
  const restore = unit === 0 || Math.abs(rest) < 1e-6 ? '' : fmt((-rest * 1000) / unit)

  const changes = new Map<number, Uint8Array>()
  const tj = (parts: readonly string[]): string => (parts.length === 0 ? '' : `[${parts.join(' ')}] TJ`)
  shows.forEach((s, j) => {
    const parts: string[] = []
    if (j === 0) parts.push(...lead.map(fmt), ...items)
    if (j === shows.length - 1 && restore) parts.push(restore)
    const draw = tj(parts)
    changes.set(s.index, bytesOf([sideEffects(pc, s), draw].filter((x) => x !== '').join(' ')))
  })
  writePageContent(doc, pageIndex, pc, changes)
}

/**
 * Replaces a line: removes its glyphs by text-only redaction (centre of each
 * glyph only, so neighbours stay) and adds `text` as a text box on its
 * baseline. Returns the text box's id (null for empty text).
 */
export function replaceByRedaction(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  line: StextLine,
  text: string,
  font: FontRef,
  fontBytes?: Uint8Array
): number | null {
  const M = mupdfModule()
  const page = doc.loadPage(pageIndex)
  try {
    // Spaces too: they're glyphs (a synthesized one covers only the gap).
    for (const ch of line.chars) {
      const xs = [ch.quad[0], ch.quad[2], ch.quad[4], ch.quad[6]]
      const ys = [ch.quad[1], ch.quad[3], ch.quad[5], ch.quad[7]]
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
      const w = x1 - x0
      const h = y1 - y0
      page.createAnnotation('Redact').setRect([x0 + w * 0.3, y0 + h * 0.3, x1 - w * 0.3, y1 - h * 0.3])
    }
    // A link over the line stays (MuPDF would delete it with the glyphs).
    keepingLinks(doc, pageIndex, () => {
      page.applyRedactions(
        false,
        M.PDFPage.REDACT_IMAGE_NONE,
        M.PDFPage.REDACT_LINE_ART_NONE,
        M.PDFPage.REDACT_TEXT_REMOVE
      )
    })
    if (text === '') return null
    const size = line.size
    const loaded = loadFont(font, fontBytes)
    const width = Math.max(2, loaded.width(text, size) + 1)
    // Form space (y up, baseline FIRST_BASELINE below the top) onto the line's baseline, along its direction.
    const toUser = invertMatrix(page.getTransform())
    const origin = transformPoint(toUser, line.chars[0]?.origin[0] ?? 0, line.chars[0]?.origin[1] ?? 0)
    const zero = transformPoint(toUser, 0, 0)
    const d = transformPoint(toUser, line.dir[0], line.dir[1])
    let ux = d[0] - zero[0]
    let uy = d[1] - zero[1]
    const n = Math.hypot(ux, uy) || 1
    ux /= n
    uy /= n
    const drop = (LINE_HEIGHT - FIRST_BASELINE) * size
    const ctm: Matrix = [ux, uy, -uy, ux, origin[0] + uy * drop, origin[1] - ux * drop]
    return addTextBoxWith(
      doc,
      pageIndex,
      { text, font, size, color: line.color, align: 'left' },
      width,
      ctm,
      fontBytes
    )
  } finally {
    page.destroy()
  }
}

/** The page has redaction marks waiting (replacing would apply them too). */
export function hasRedactMarks(page: Mupdf.PDFPage): boolean {
  return page.getAnnotations().some((a) => a.getType() === 'Redact')
}

/** What the editor shows for a line. */
export function lineInfo(pageIndex: number, line: StextLine, v: Verdict): TextLineInfo {
  return {
    page: pageIndex,
    text: line.text,
    bbox: line.bbox,
    origin: line.chars[0]?.origin ?? [line.bbox[0], line.bbox[3]],
    dir: line.dir,
    size: line.size,
    color: line.color,
    font: line.font,
    inPlace: v.inPlace ? { chars: [...v.inPlace.chars].join('') } : null,
    reason: v.reason
  }
}
