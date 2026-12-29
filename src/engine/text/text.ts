import type * as Mupdf from 'mupdf'
import type { TextLine } from '@shared/engine-types'

/**
 * Extracts a page's text as lines in MuPDF's reading order, with one quad
 * (8 numbers, MuPDF page space) per UTF-16 code unit of `text`, so string
 * offsets index straight into the quads. Ligatures arrive already expanded
 * (MuPDF's default), each expanded letter sharing the ligature's quad.
 */
export function extractLines(page: Mupdf.Page): TextLine[] {
  const st = page.toStructuredText('preserve-whitespace')
  const lines: TextLine[] = []
  let block = -1
  let current: { text: string; quads: number[]; bbox: Mupdf.Rect; wmode: number } | null = null
  try {
    st.walk({
      beginTextBlock() {
        block++
      },
      beginLine(bbox, wmode) {
        current = { text: '', quads: [], bbox, wmode }
      },
      onChar(c, _origin, _font, _size, quad) {
        if (!current) return
        for (let i = 0; i < c.length; i++) {
          current.text += c[i] ?? ''
          current.quads.push(...quad)
        }
      },
      endLine() {
        const l = current
        if (l && l.text.length > 0) {
          lines.push({
            text: l.text,
            quads: l.quads,
            block,
            bbox: [l.bbox[0], l.bbox[1], l.bbox[2], l.bbox[3]],
            wmode: l.wmode
          })
        }
        current = null
      }
    })
  } finally {
    st.destroy()
  }
  return lines
}

/** A small LRU of extracted page text, shared by the text layer and search. */
export class PageTextCache {
  private readonly map = new Map<string, TextLine[]>()

  constructor(private readonly limit = 200) {}

  get(docId: string, page: number, load: () => TextLine[]): TextLine[] {
    const key = `${docId}|${page}`
    const hit = this.map.get(key)
    if (hit) {
      this.map.delete(key)
      this.map.set(key, hit)
      return hit
    }
    const lines = load()
    this.map.set(key, lines)
    if (this.map.size > this.limit) {
      const oldest = this.map.keys().next().value
      if (oldest !== undefined) this.map.delete(oldest)
    }
    return lines
  }

  forget(docId: string): void {
    for (const k of [...this.map.keys()]) if (k.startsWith(`${docId}|`)) this.map.delete(k)
  }
}
