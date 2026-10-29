import type * as Mupdf from 'mupdf'
import { LIGATURES } from '@shared/text'

/**
 * The export model (M14, D-037): a document's text as headings,
 * paragraphs and lists, with bold and italic, images and page breaks.
 * Markdown, HTML and Word are written from it. Reflowed, not positioned:
 * the reading order is MuPDF's structured text.
 *
 * Headings are guessed from font size: the body size is the most common
 * one; larger sizes (by 15 % or more) rank as heading levels 1–3, the
 * largest first. A size used once, in the first block, is the title.
 */

export interface Span {
  readonly text: string
  readonly bold: boolean
  readonly italic: boolean
}

export type Block =
  | { readonly kind: 'page'; readonly number: number }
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

interface Run {
  text: string
  bold: boolean
  italic: boolean
  size: number
}
interface RawLine {
  runs: Run[]
}
type RawBlock =
  | { kind: 'text'; lines: RawLine[]; top: number; left: number }
  | { kind: 'image'; image: Mupdf.Image; width: number; height: number }

const BOLD = /bold|black|heavy|semibold|demi/i
const ITALIC = /italic|oblique/i
const BULLET = /^\s*[•◦▪‣∙·\-–*]\s+/
const NUMBERED = /^\s*(?:\d{1,3}|[a-zA-Z])[.)]\s+/
const HYPHENS = new Set(['-', '­', '‐'])

const fixLigatures = (s: string): string => s.replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c)
const lineText = (l: RawLine): string => l.runs.map((r) => r.text).join('')
const roundSize = (s: number): number => Math.round(s * 2) / 2

/** The page's text blocks and images, with each character's size and style. */
function readPage(page: Mupdf.Page, images: boolean): RawBlock[] {
  const out: RawBlock[] = []
  let block: RawLine[] | null = null
  let blockBox: Mupdf.Rect = [0, 0, 0, 0]
  let line: RawLine | null = null
  const st = page.toStructuredText(images ? 'preserve-images' : '')
  try {
    st.walk({
      beginTextBlock(bbox) {
        block = []
        blockBox = bbox
      },
      beginLine() {
        line = { runs: [] }
      },
      onChar(c, _origin, font, size) {
        if (!line) return
        const name = font.getName()
        const bold = font.isBold() || BOLD.test(name)
        const italic = font.isItalic() || ITALIC.test(name)
        const last = line.runs[line.runs.length - 1]
        if (last && last.bold === bold && last.italic === italic && Math.abs(last.size - size) < 0.6)
          last.text += c
        else line.runs.push({ text: c, bold, italic, size })
      },
      endLine() {
        if (block && line && lineText(line).trim() !== '') block.push(line)
        line = null
      },
      endTextBlock() {
        if (block && block.length > 0)
          out.push({ kind: 'text', lines: block, top: blockBox[1], left: blockBox[0] })
        block = null
      },
      onImageBlock(bbox, _transform, image) {
        out.push({ kind: 'image', image, width: bbox[2] - bbox[0], height: bbox[3] - bbox[1] })
      }
    })
  } finally {
    st.destroy()
  }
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
  if (!lines.some((l) => marker(l) !== null) || marker(lines[0] ?? { runs: [] }) === null)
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

/** The model of pages [from, to). `onPage` hears progress (pages read). */
export function buildModel(
  doc: Mupdf.Document,
  opts: { readonly images: boolean; readonly from?: number; readonly to?: number },
  onPage?: (done: number, total: number) => void
): ExportModel {
  const from = Math.max(0, opts.from ?? 0)
  const to = Math.min(doc.countPages(), opts.to ?? doc.countPages())
  const pages: RawBlock[][] = []
  for (let p = from; p < to; p++) {
    const page = doc.loadPage(p)
    try {
      pages.push(readPage(page, opts.images))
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
  return { title, blocks }
}
