import type * as Mupdf from 'mupdf'
import type { LabelRange, LabelStyle } from '@shared/pages/page-labels'

/**
 * Page labels (M5): read from the /PageLabels number tree ourselves (no
 * pages loaded); written through MuPDF's setPageLabels (S22).
 */

const STYLES: ReadonlySet<string> = new Set(['D', 'r', 'R', 'a', 'A'])

/** The document's label ranges, in page order. Malformed entries are skipped. */
export function readLabelRanges(doc: Mupdf.PDFDocument): LabelRange[] {
  const tree = doc.getTrailer().get('Root', 'PageLabels')
  const out: LabelRange[] = []
  const walk = (node: Mupdf.PDFObject, depth: number): void => {
    if (!node.isDictionary() || depth > 16) return
    const nums = node.get('Nums')
    if (nums.isArray()) {
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const key = nums.get(i)
        const v = nums.get(i + 1)
        if (!key.isNumber() || !v.isDictionary()) continue
        const s = v.get('S')
        const style: LabelStyle = s.isName() && STYLES.has(s.asName()) ? (s.asName() as LabelStyle) : 'none'
        const p = v.get('P')
        const st = v.get('St')
        out.push({
          start: Math.max(0, Math.floor(key.asNumber())),
          style,
          prefix: p.isString() ? p.asString() : '',
          first: st.isNumber() ? Math.max(1, Math.floor(st.asNumber())) : 1
        })
      }
    }
    const kids = node.get('Kids')
    if (kids.isArray())
      kids.forEach((k) => {
        walk(k, depth + 1)
      })
  }
  walk(tree, 0)
  return out.sort((a, b) => a.start - b.start)
}

/** Replaces all label ranges (none: plain page numbers again). */
export function writeLabelRanges(doc: Mupdf.PDFDocument, ranges: readonly LabelRange[]): void {
  doc.getTrailer().get('Root').delete('PageLabels')
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    doc.setPageLabels(r.start, r.style === 'none' ? '\0' : r.style, r.prefix, r.first)
  }
}
