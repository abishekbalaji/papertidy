import type { PageText } from '../engine-types'
import type { TextPos } from '../text/text'

/** Quads for text-markup annotations, one per line segment, on one page. */
export interface PageQuads {
  readonly page: number
  /** MuPDF quads in page space: [ulx, uly, urx, ury, llx, lly, lrx, lry]. */
  readonly quads: readonly (readonly number[])[]
}

/**
 * Turns a text selection into markup quads (M4): per line, from the first
 * selected character's left edge to the last one's right edge, following
 * the glyphs' orientation (rotated text gets rotated quads). Spaces at either
 * end of a line segment are left out, as in Acrobat.
 */
export function selectionQuads(pages: readonly PageText[], start: TextPos, end: TextPos): PageQuads[] {
  const out: PageQuads[] = []
  for (const text of pages) {
    if (text.page < start.page || text.page > end.page) continue
    const quads: number[][] = []
    text.lines.forEach((line, li) => {
      if (text.page === start.page && li < start.line) return
      if (text.page === end.page && li > end.line) return
      let s = text.page === start.page && li === start.line ? start.char : 0
      let e = text.page === end.page && li === end.line ? end.char : line.text.length
      e = Math.min(e, line.text.length)
      while (s < e && /\s/.test(line.text[s] ?? '')) s++
      while (e > s && /\s/.test(line.text[e - 1] ?? '')) e--
      if (e <= s) return
      const q = line.quads
      const a = s * 8
      const b = (e - 1) * 8
      quads.push([
        q[a] ?? 0,
        q[a + 1] ?? 0, // upper-left of the first
        q[b + 2] ?? 0,
        q[b + 3] ?? 0, // upper-right of the last
        q[a + 4] ?? 0,
        q[a + 5] ?? 0, // lower-left of the first
        q[b + 6] ?? 0,
        q[b + 7] ?? 0 // lower-right of the last
      ])
    })
    if (quads.length > 0) out.push({ page: text.page, quads })
  }
  return out
}
