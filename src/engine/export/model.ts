import type * as Mupdf from 'mupdf'
import { LIGATURES } from '@shared/text/text'
import {
  fillGrid,
  linesIn,
  pageColumns,
  ruledGrids,
  unruledGrids,
  type Box,
  type FilledGrid,
  type RawLine
} from './tables'

/**
 * The export model (M14, D-037): a document's text as headings,
 * paragraphs and lists, with bold and italic, images and page breaks.
 * Markdown, HTML and Word are written from it. Reflowed, not positioned:
 * the reading order is MuPDF's structured text.
 *
 * Headings are guessed from font size: the body size is the most common
 * one; larger sizes (by 15 % or more) rank as heading levels 1–3, the
 * largest first. A size used once, in the first block, is the title.
 *
 * Tables and page columns (X2, D-046) come from `tables.ts`: a table's
 * text leaves the flow and goes into its cells; a table that runs onto
 * the next page, its header repeated, is one table.
 */

export interface Span {
  readonly text: string
  readonly bold: boolean
  readonly italic: boolean
}

export interface TableCell {
  readonly spans: readonly Span[]
  readonly colSpan: number
  readonly rowSpan: number
}

export type Block =
  | { readonly kind: 'page'; readonly number: number }
  | {
      readonly kind: 'table'
      /** Drawn with lines (borders), or only lined up. */
      readonly ruled: boolean
      /** Column widths, points. */
      readonly widths: readonly number[]
      /** Leading rows that are a header (bold), repeated on each page in Word. */
      readonly header: number
      /** Cells by row and column; null where a merged cell covers it. */
      readonly rows: readonly (readonly (TableCell | null)[])[]
    }
  | {
      /** The blocks after this, until the next `columns` or page, flow in `count` columns. */
      readonly kind: 'columns'
      readonly count: number
    }
  | {
      readonly kind: 'heading'
      readonly level: 1 | 2 | 3
      readonly text: string
      /** Top-left of its block on the page (MuPDF page space), for bookmarks (M16). */
      readonly top?: number
      readonly left?: number
    }
  | { readonly kind: 'paragraph'; readonly spans: readonly Span[] }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly (readonly Span[])[] }
  | {
      readonly kind: 'image'
      readonly data: Uint8Array
      readonly mime: 'image/png' | 'image/jpeg'
      /** Drawn size in points. */
      readonly width: number
      readonly height: number
    }

export interface ExportModel {
  readonly title: string | null
  readonly blocks: readonly Block[]
}

type RawBlock =
  | { kind: 'text'; lines: RawLine[]; top: number; left: number; bbox: Box }
  | { kind: 'image'; image: Mupdf.Image; width: number; height: number }
  | { kind: 'table'; table: FilledGrid }
  | { kind: 'columns'; count: number }

const BOLD = /bold|black|heavy|semibold|demi/i
const ITALIC = /italic|oblique/i
const BULLET = /^\s*[•◦▪‣∙·\-–*]\s+/
const NUMBERED = /^\s*(?:\d{1,3}|[a-zA-Z])[.)]\s+/
const HYPHENS = new Set(['-', '­', '‐'])

const fixLigatures = (s: string): string => s.replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c)
const lineText = (l: RawLine): string => l.runs.map((r) => r.text).join('')
const roundSize = (s: number): number => Math.round(s * 2) / 2

/** The page's text blocks and images, with each character's size, style and place. */
function readPage(page: Mupdf.Page, images: boolean, tables: boolean): RawBlock[] {
  const out: RawBlock[] = []
  let block: RawLine[] | null = null
  let blockBox: Mupdf.Rect = [0, 0, 0, 0]
  let line: RawLine | null = null
  let vectors = 0
  const options = [images ? 'preserve-images' : '', tables ? 'vectors' : ''].filter(Boolean).join(',')
  const st = page.toStructuredText(options)
  try {
    st.walk({
      beginTextBlock(bbox) {
        block = []
        blockBox = bbox
      },
      beginLine(bbox) {
        line = { runs: [], bbox: [bbox[0], bbox[1], bbox[2], bbox[3]], chars: [] }
      },
      onChar(c, _origin, font, size, quad) {
        if (!line) return
        const name = font.getName()
        const bold = font.isBold() || BOLD.test(name)
        const italic = font.isItalic() || ITALIC.test(name)
        const last = line.runs[line.runs.length - 1]
        if (last && last.bold === bold && last.italic === italic && Math.abs(last.size - size) < 0.6)
          last.text += c
        else line.runs.push({ text: c, bold, italic, size })
        const xs = [quad[0], quad[2], quad[4], quad[6]]
        line.chars.push({ c, x0: Math.min(...xs), x1: Math.max(...xs), bold, italic, size })
      },
      endLine() {
        if (block && line && lineText(line).trim() !== '') block.push(line)
        line = null
      },
      endTextBlock() {
        if (block && block.length > 0)
          out.push({
            kind: 'text',
            lines: block,
            top: blockBox[1],
            left: blockBox[0],
            bbox: [blockBox[0], blockBox[1], blockBox[2], blockBox[3]]
          })
        block = null
      },
      onImageBlock(bbox, _transform, image) {
        out.push({ kind: 'image', image, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] })
      },
      onVector() {
        vectors++
      }
    })
  } finally {
    st.destroy()
  }
  if (!tables) return out
  // Ruled tables need lines: MuPDF's table finder only runs on pages that draw some.
  const lines = out.flatMap((b) => (b.kind === 'text' ? b.lines : []))
  const ruled = vectors >= 4 ? ruledGrids(page) : []
  const taken = new Set(ruled.flatMap((g) => linesIn(g, lines)))
  const grids = [...ruled, ...unruledGrids(lines.filter((l) => !taken.has(l)))]
  return withColumns(withTables(out, grids))
}

/** Each grid's lines leave their blocks; the table stands where its first line was. */
function withTables(blocks: RawBlock[], grids: readonly ReturnType<typeof ruledGrids>[number][]): RawBlock[] {
  if (grids.length === 0) return blocks
  const lines = blocks.flatMap((b) => (b.kind === 'text' ? b.lines : []))
  const owner = new Map<RawLine, number>()
  const filled: (FilledGrid | null)[] = grids.map((g, k) => {
    const mine = linesIn(g, lines).filter((l) => !owner.has(l))
    const t = fillGrid(g, mine)
    // A table needs text in two cells or more.
    const used = t.cells.flat().filter((c) => c && c.lines.length > 0).length
    if (used < 2) return null
    for (const l of mine) owner.set(l, k)
    return t
  })
  const placed = new Set<number>()
  const out: RawBlock[] = []
  for (const b of blocks) {
    if (b.kind !== 'text') {
      out.push(b)
      continue
    }
    const keep: RawLine[] = []
    for (const l of b.lines) {
      const k = owner.get(l)
      if (k === undefined) {
        keep.push(l)
        continue
      }
      const t = filled[k]
      if (!placed.has(k) && t) {
        if (keep.length > 0) out.push({ ...b, lines: keep.splice(0) })
        out.push({ kind: 'table', table: t })
        placed.add(k)
      }
    }
    if (keep.length > 0) out.push({ ...b, lines: keep })
  }
  return out
}

/** Blocks standing in columns, column by column, between `columns` markers. */
function withColumns(blocks: RawBlock[]): RawBlock[] {
  const text = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.kind === 'text')
  const cols = pageColumns(
    text.map(({ b }) =>
      b.kind === 'text' ? { bbox: b.bbox, lines: b.lines.length } : { bbox: [0, 0, 0, 0], lines: 0 }
    )
  )
  if (!cols) return blocks
  const members = cols.order.map((k) => text[k]?.i ?? -1)
  const set = new Set(members)
  const first = Math.min(...members)
  const out: RawBlock[] = []
  blocks.forEach((b, i) => {
    if (i === first) {
      out.push({ kind: 'columns', count: cols.count })
      for (const m of members) {
        const mb = blocks[m]
        if (mb) out.push(mb)
      }
      out.push({ kind: 'columns', count: 1 })
    } else if (!set.has(i)) out.push(b)
  })
  return out
}

/** The size most characters have (by count), for a line or the whole document. */
function sizeOf(lines: readonly RawLine[]): number {
  const count = new Map<number, number>()
  for (const l of lines)
    for (const r of l.runs) count.set(roundSize(r.size), (count.get(roundSize(r.size)) ?? 0) + r.text.length)
  let best = 0
  let n = -1
  for (const [s, c] of count) if (c > n || (c === n && s < best)) [best, n] = [s, c]
  return best
}

/** Joins lines into running spans: a hyphen at a line end before a lowercase letter is dropped. */
function joinSpans(lines: readonly RawLine[]): Span[] {
  const spans: Span[] = []
  const push = (text: string, bold: boolean, italic: boolean): void => {
    const last = spans[spans.length - 1]
    if (last && last.bold === bold && last.italic === italic)
      spans[spans.length - 1] = { ...last, text: last.text + text }
    else spans.push({ text, bold, italic })
  }
  lines.forEach((l, i) => {
    const runs = l.runs.map((r) => ({ ...r, text: fixLigatures(r.text) }))
    const lastRun = runs[runs.length - 1]
    if (lastRun) lastRun.text = lastRun.text.replace(/\s+$/, '')
    const next = lines[i + 1]
    const nextFirst = next ? (lineText(next).trimStart()[0] ?? '') : ''
    const end = lastRun?.text.slice(-1) ?? ''
    const hyphenJoin = next !== undefined && HYPHENS.has(end) && /\p{Ll}/u.test(nextFirst)
    if (lastRun && (hyphenJoin || end === '­')) lastRun.text = lastRun.text.slice(0, -1)
    for (const r of runs) if (r.text !== '') push(r.text, r.bold, r.italic)
    if (next !== undefined && !hyphenJoin) {
      const last = spans[spans.length - 1]
      if (last) push(' ', last.bold, last.italic)
    }
  })
  return spans.map((s) => ({ ...s, text: s.text.replace(/\s{2,}/g, ' ') })).filter((s) => s.text !== '')
}

const stripMarker = (spans: Span[], marker: RegExp): Span[] => {
  const [first, ...rest] = spans
  if (!first) return spans
  const text = first.text.replace(marker, '')
  return text === '' ? rest : [{ ...first, text }, ...rest]
}

/** A text block as list blocks and paragraphs: marked lines start items, unmarked lines continue them. */
function listOrParagraph(lines: readonly RawLine[]): Block[] {
  const marker = (l: RawLine): 'bullet' | 'number' | null => {
    const t = lineText(l)
    return BULLET.test(t) ? 'bullet' : NUMBERED.test(t) ? 'number' : null
  }
  const first = lines[0]
  if (!first || !lines.some((l) => marker(l) !== null) || marker(first) === null)
    return [{ kind: 'paragraph', spans: joinSpans(lines) }]
  const out: Block[] = []
  let kind: 'bullet' | 'number' | null = null
  let items: RawLine[][] = []
  const flush = (): void => {
    if (kind && items.length > 0)
      out.push({
        kind: 'list',
        ordered: kind === 'number',
        items: items.map((it) => stripMarker(joinSpans(it), kind === 'number' ? NUMBERED : BULLET))
      })
    items = []
  }
  for (const l of lines) {
    const m = marker(l)
    if (m === null) {
      items[items.length - 1]?.push(l)
      continue
    }
    if (m !== kind) {
      flush()
      kind = m
    }
    items.push([l])
  }
  flush()
  return out
}

function imageData(image: Mupdf.Image): { data: Uint8Array; mime: 'image/png' | 'image/jpeg' } | null {
  try {
    const pm = image.toPixmap()
    try {
      // Photos (large, opaque) as JPEG; drawings, small and transparent images as PNG.
      const photo =
        pm.getAlpha() === 0 && pm.getWidth() * pm.getHeight() > 250_000 && pm.getNumberOfComponents() >= 3
      return photo
        ? { data: pm.asJPEG(85).slice(), mime: 'image/jpeg' }
        : { data: pm.asPNG().slice(), mime: 'image/png' }
    } finally {
      pm.destroy()
    }
  } catch {
    return null
  }
}

/** A table's rows from its grid; leading bold rows are its header. */
function tableBlock(t: FilledGrid): Extract<Block, { kind: 'table' }> {
  const rows = t.cells.map((row) =>
    row.map((c) => (c ? { spans: joinSpans(c.lines), colSpan: c.colSpan, rowSpan: c.rowSpan } : null))
  )
  const bold = (row: readonly (TableCell | null)[]): boolean => {
    const filled = row.filter((c): c is TableCell => c !== null && c.spans.some((s) => s.text.trim() !== ''))
    return filled.length > 0 && filled.every((c) => c.spans.every((s) => s.bold || s.text.trim() === ''))
  }
  let header = 0
  while (header < rows.length - 1 && bold(rows[header] ?? [])) header++
  // A table bold throughout has no header to tell apart: its first row, at most; never more than 3.
  if (rows.every(bold)) header = Math.min(1, rows.length - 1)
  header = Math.min(header, 3)
  return { kind: 'table', ruled: t.grid.left !== null, widths: t.widths, header, rows }
}

const rowText = (row: readonly (TableCell | null)[]): string =>
  row.map((c) => (c ? c.spans.map((s) => s.text).join('') : '')).join('\u0001')

/**
 * A table that ends one page and one that starts the next, with the same
 * columns, are one table: the page marker moves after it, and the next
 * page's repeated header goes.
 */
function joinAcrossPages(blocks: readonly Block[]): Block[] {
  const out: Block[] = []
  for (const b of blocks) {
    // The last block before the page markers just written.
    let k = out.length - 1
    while (k >= 0 && out[k]?.kind === 'page') k--
    const prev = out[k]
    if (
      b.kind === 'table' &&
      k < out.length - 1 &&
      prev?.kind === 'table' &&
      prev.ruled === b.ruled &&
      prev.widths.length === b.widths.length &&
      prev.widths.every((w, j) => Math.abs(w - (b.widths[j] ?? 0)) < 3)
    ) {
      const repeated =
        prev.header > 0 &&
        b.header === prev.header &&
        b.rows.slice(0, prev.header).every((row, j) => rowText(row) === rowText(prev.rows[j] ?? []))
      out[k] = { ...prev, rows: [...prev.rows, ...(repeated ? b.rows.slice(prev.header) : b.rows)] }
      continue
    }
    out.push(b)
  }
  return out
}

/** The model of pages [from, to). `onPage` hears progress (pages read). */
export function buildModel(
  doc: Mupdf.Document,
  opts: {
    readonly images: boolean
    readonly from?: number
    readonly to?: number
    /** Find tables and columns (default true; headings for bookmarks don't need them). */
    readonly tables?: boolean
  },
  onPage?: (done: number, total: number) => void
): ExportModel {
  const from = Math.max(0, opts.from ?? 0)
  const to = Math.min(doc.countPages(), opts.to ?? doc.countPages())
  const pages: RawBlock[][] = []
  for (let p = from; p < to; p++) {
    const page = doc.loadPage(p)
    try {
      pages.push(readPage(page, opts.images, opts.tables ?? true))
    } finally {
      page.destroy()
    }
    onPage?.(p - from + 1, to - from)
  }
  const allLines = pages.flatMap((bs) => bs.flatMap((b) => (b.kind === 'text' ? b.lines : [])))
  const body = sizeOf(allLines)
  // Sizes clearly above the body text, largest first.
  const sizes = [...new Set(allLines.map((l) => sizeOf([l])))]
    .filter((s) => s >= body * 1.15)
    .sort((a, b) => b - a)
  const firstBlock = pages[0]?.find((b) => b.kind === 'text')
  const largest = sizes[0]
  const largestUses = allLines.filter((l) => sizeOf([l]) === largest).length
  const titleSize =
    largest !== undefined &&
    largestUses === 1 &&
    firstBlock?.kind === 'text' &&
    sizeOf(firstBlock.lines) === largest &&
    sizes.length > 1
      ? largest
      : null
  const levels = sizes.filter((s) => s !== titleSize)
  const levelOf = (s: number): 1 | 2 | 3 => Math.min(3, levels.indexOf(s) + 1) as 1 | 2 | 3

  let title: string | null = null
  const blocks: Block[] = []
  pages.forEach((raw, i) => {
    blocks.push({ kind: 'page', number: from + i + 1 })
    for (const b of raw) {
      if (b.kind === 'table') {
        blocks.push(tableBlock(b.table))
        continue
      }
      if (b.kind === 'columns') {
        blocks.push({ kind: 'columns', count: b.count })
        continue
      }
      if (b.kind === 'image') {
        const d = imageData(b.image)
        if (d) blocks.push({ kind: 'image', ...d, width: b.width, height: b.height })
        continue
      }
      const size = sizeOf(b.lines)
      const text = joinSpans(b.lines)
        .map((s) => s.text)
        .join('')
        .trim()
      if (titleSize !== null && size === titleSize && title === null) {
        title = text
        continue
      }
      if (levels.includes(size) && text.length <= 200)
        blocks.push({ kind: 'heading', level: levelOf(size), text, top: b.top, left: b.left })
      else blocks.push(...listOrParagraph(b.lines))
    }
  })
  return { title, blocks: joinAcrossPages(blocks) }
}
