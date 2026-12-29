import type * as Mupdf from 'mupdf'
import { regions, summarize, type CompareResult, type Rect4, type TextChange } from '@shared/compare/compare'
import { changeList, type ChangeItem } from '@shared/compare/compare-changes'
import { FIRST_BASELINE, LINE_HEIGHT, layoutText } from '@shared/text/text-layout'
import { createAnnotation } from '../annotations/annotations'
import { OUTPUT_OPTIONS } from '../pages/assemble'
import { fontObject, type LoadedFont } from '../content/fonts'
import { saveOutput } from '../core/output'
import { extractLines } from '../text/text'

/**
 * Export Annotated PDF (M15, D-038): the new version with the changes as
 * standard annotations, after summary pages listing them. The annotations:
 * - Highlight: inserted (green) and replaced (amber, the old text in the note) words;
 * - Caret: where words were deleted, with the deleted text;
 * - Square: areas that look different, at the chosen sensitivity;
 * - FreeText: a label on inserted and moved pages;
 * - Text (a note): where a deleted page was, and page-size changes.
 */

export const AUTHOR = 'PaperTidy Compare'

export interface ExportComparisonOptions {
  readonly oldName: string
  readonly newName: string
  readonly threshold: number
}

const GREEN: [number, number, number] = [0.2, 0.75, 0.3]
const AMBER: [number, number, number] = [1, 0.75, 0]
const RED: [number, number, number] = [0.86, 0.15, 0.15]

function textAnnots(doc: Mupdf.PDFDocument, c: TextChange): void {
  if (c.kind !== 'delete') {
    const byPage = new Map<number, (readonly number[])[]>()
    for (const w of c.new) byPage.set(w.page, [...(byPage.get(w.page) ?? []), ...w.quads])
    for (const [page, quads] of byPage)
      createAnnotation(doc, page, {
        type: 'Highlight',
        quads,
        color: c.kind === 'insert' ? GREEN : AMBER,
        opacity: 1,
        author: AUTHOR,
        contents:
          c.kind === 'insert' ? `Inserted: ${c.newText}` : `Replaced “${c.oldText}” with “${c.newText}”`
      })
    return
  }
  const at = c.newAt
  if (!at) return
  const page = doc.loadPage(at.page)
  try {
    const caret = page.createAnnotation('Caret')
    caret.setRect([at.x - 4, at.y + at.height * 0.4, at.x + 4, at.y + at.height + 2])
    caret.setColor(RED)
    caret.setAuthor(AUTHOR)
    caret.setContents(`Deleted: ${c.oldText}`)
    caret.update()
  } finally {
    page.destroy()
  }
}

function label(doc: Mupdf.PDFDocument, page: number, text: string): void {
  createAnnotation(doc, page, {
    type: 'FreeText',
    rect: [12, 12, 300, 32],
    font: 'Helv',
    size: 11,
    color: RED,
    background: [1, 1, 0.85],
    borderWidth: 1,
    opacity: 1,
    author: AUTHOR,
    contents: text
  })
}

function note(doc: Mupdf.PDFDocument, page: number, text: string): void {
  createAnnotation(doc, page, {
    type: 'Text',
    at: [4, 40],
    icon: 'Comment',
    color: RED,
    opacity: 1,
    author: AUTHOR,
    contents: text
  })
}

/** The boxes of a page's text lines (page space). */
function textLines(doc: Mupdf.PDFDocument, page: number): Rect4[] {
  const p = doc.loadPage(page)
  try {
    return extractLines(p).map((l) => l.bbox)
  } finally {
    p.destroy()
  }
}

/** Adds the change annotations to `doc` (the new version). */
function annotate(doc: Mupdf.PDFDocument, r: CompareResult, threshold: number): void {
  for (const c of r.text) textAnnots(doc, c)
  const pages = doc.countPages()
  r.rows.forEach((row, i) => {
    if (row.kind === 'inserted') label(doc, row.b, 'Inserted page: not in the old version')
    else if (row.kind === 'moved') label(doc, row.b, `Moved: this was old page ${row.a + 1}`)
    else if (row.kind === 'deleted') {
      // On the next new page (or the last one), where it would have been.
      const next = r.rows.slice(i + 1).find((x) => 'b' in x)
      const at = next && 'b' in next ? next.b : pages - 1
      if (at >= 0) note(doc, at, `Old page ${row.a + 1} was deleted before this page.`)
    }
  })
  for (const v of r.visual) {
    const row = r.rows[v.row]
    if (!row || !('b' in row)) continue
    if (v.sizeChanged && 'a' in row) {
      const a = r.old.sizes[row.a]
      const b = r.new.sizes[row.b]
      if (a && b)
        note(
          doc,
          row.b,
          `Page size changed: ${Math.round(a.width)} × ${Math.round(a.height)} pt to ${Math.round(b.width)} × ${Math.round(b.height)} pt`
        )
    }
    if (v.max <= threshold) continue
    // Areas over text are the text diff's (highlights and carets), including text
    // that only moved; a box goes where something else changed.
    const lines = textLines(doc, row.b)
    const overText = (b: Rect4): boolean =>
      lines.some((l) => b[0] < l[2] && l[0] < b[2] && b[1] < l[3] && l[1] < b[3])
    for (const box of regions(v, threshold).filter((b) => !overText(b)))
      createAnnotation(doc, row.b, {
        type: 'Square',
        rect: [box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2],
        borderWidth: 1.5,
        interiorColor: [],
        color: RED,
        opacity: 1,
        author: AUTHOR,
        contents: 'Looks different from the old version'
      })
  }
}

const PAGE = { width: 612, height: 792 }
const MARGIN = 54

interface Line {
  readonly text: string
  readonly bold: boolean
  readonly size: number
  /** Space before the line, in points. */
  readonly gap: number
}

function summaryLines(r: CompareResult, o: ExportComparisonOptions): Line[] {
  const s = summarize(r, o.threshold)
  const line = (text: string, bold = false, size = 10, gap = 0): Line => ({ text, bold, size, gap })
  const where = (it: ChangeItem): string => {
    const row = r.rows[it.row]
    if (!row) return ''
    if ('b' in row && it.side === 'new') return `New p. ${row.b + 1}`
    return 'a' in row ? `Old p. ${row.a + 1}` : 'b' in row ? `New p. ${row.b + 1}` : ''
  }
  const text = changeList(r, 'text', o.threshold).filter((x) => x.text !== undefined)
  const visual = changeList(r, 'visual', o.threshold)
  const pages = visual.filter((x) => x.kind.startsWith('page-'))
  const looks = visual.filter((x) => x.kind === 'visual' || x.kind === 'size')
  const out: Line[] = [
    line('Comparison', true, 18),
    line(`Old: ${o.oldName}`, false, 10, 8),
    line(`New: ${o.newName}`),
    line('Summary', true, 13, 14),
    line(
      `Text: ${s.replaced} replaced, ${s.inserted} inserted, ${s.deleted} deleted (${s.wordsInserted} words in, ${s.wordsDeleted} words out)`,
      false,
      10,
      4
    ),
    line(`Pages: ${s.pagesInserted} inserted, ${s.pagesDeleted} deleted, ${s.pagesMoved} moved`),
    line(`Pages that look different: ${s.pagesVisual}; pages that changed size: ${s.pagesResized}`)
  ]
  if (r.textless.old + r.textless.new > 0) out.push(line('Pages without text were compared visually only.'))
  const section = (title: string, items: readonly ChangeItem[], located: boolean): void => {
    if (items.length === 0) return
    out.push(line(title, true, 13, 14))
    items.forEach((it, k) => {
      out.push(line(located ? `${where(it)}: ${it.label}` : it.label, false, 10, k === 0 ? 4 : 0))
    })
  }
  // Page and visual entries name their page already.
  section('Text changes', text, true)
  section('Page changes', pages, false)
  section('Looks different', looks, false)
  out.push(
    line(
      'The changes are marked on the pages that follow, as annotations by “PaperTidy Compare”.',
      false,
      9,
      14
    )
  )
  return out
}

/** Writes the summary as pages at the front of `doc`. Returns how many pages it took. */
function addSummary(
  doc: Mupdf.PDFDocument,
  lines: readonly Line[],
  regular: LoadedFont,
  bold: LoadedFont
): number {
  const width = PAGE.width - 2 * MARGIN
  const all = `${lines.map((l) => l.text).join('\n')}?`
  const refs = { F0: fontObject(doc, regular, all), F1: fontObject(doc, bold, all) }
  const resources = doc.addObject({ Font: refs })
  const pages: string[][] = [[]]
  let y = PAGE.height - MARGIN
  const num = (n: number): string => (Math.round(n * 100) / 100).toString()
  for (const l of lines) {
    const font = l.bold ? bold : regular
    // Characters the font can't show (changed text can be anything) become "?".
    const missing = new Set(font.missing(l.text))
    const shown = Array.from(l.text, (c) => (missing.has(c) ? '?' : c)).join('')
    const laid = layoutText(shown, width, 'left', (t) => font.width(t, l.size))
    y -= l.gap
    laid.forEach((ll, i) => {
      const step = i === 0 ? FIRST_BASELINE * l.size : LINE_HEIGHT * l.size
      if (y - step < MARGIN) {
        pages.push([])
        y = PAGE.height - MARGIN
      }
      y -= step
      pages[pages.length - 1]?.push(
        `BT /${l.bold ? 'F1' : 'F0'} ${num(l.size)} Tf 1 0 0 1 ${num(MARGIN + ll.x)} ${num(y)} Tm ${font.encode(ll.text)} Tj ET`
      )
    })
    y -= (LINE_HEIGHT - FIRST_BASELINE) * l.size
  }
  pages.forEach((ops, i) => {
    doc.insertPage(i, doc.addPage([0, 0, PAGE.width, PAGE.height], 0, resources, `0 g\n${ops.join('\n')}\n`))
  })
  return pages.length
}

/**
 * The annotated comparison as a new PDF, unencrypted (a report of its own;
 * the new version's password isn't carried over). Returns the bytes and how
 * many summary pages lead it.
 */
export function exportComparison(
  doc: Mupdf.PDFDocument,
  r: CompareResult,
  o: ExportComparisonOptions,
  regular: LoadedFont,
  bold: LoadedFont,
  password?: string
): { bytes: Uint8Array<ArrayBuffer>; summaryPages: number } {
  annotate(doc, r, o.threshold)
  const summaryPages = addSummary(doc, summaryLines(r, o), regular, bold)
  return { bytes: saveOutput(doc, password, `${OUTPUT_OPTIONS},encrypt=none`), summaryPages }
}
