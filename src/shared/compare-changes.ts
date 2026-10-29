import { regions, type CompareResult, type Rect4, type TextChange } from './compare'

/** One entry of the comparison's change list, in reading order of the rows. */
export interface ChangeItem {
  readonly row: number
  /** Where to scroll: the side and the point (points, page space) to bring into view. */
  readonly side: 'old' | 'new'
  readonly y: number
  readonly label: string
  readonly kind:
    'insert' | 'delete' | 'replace' | 'page-inserted' | 'page-deleted' | 'page-moved' | 'visual' | 'size'
  /** Index into result.text for text changes. */
  readonly text?: number
}

const quote = (s: string, max = 40): string => `“${s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s}”`

function describe(c: TextChange): string {
  if (c.kind === 'insert') return `Inserted ${quote(c.newText)}`
  if (c.kind === 'delete') return `Deleted ${quote(c.oldText)}`
  return `Replaced ${quote(c.oldText, 24)} with ${quote(c.newText, 24)}`
}

const top = (quads: readonly (readonly number[])[] | undefined): number => quads?.[0]?.[1] ?? 0

/**
 * The change list for the text view (text and page changes) or the visual
 * view (page changes, visual regions and size changes), ordered by row and
 * then by position on the page.
 */
export function changeList(r: CompareResult, mode: 'text' | 'visual', threshold: number): ChangeItem[] {
  const rowOfOld = new Map<number, number>()
  const rowOfNew = new Map<number, number>()
  r.rows.forEach((row, i) => {
    if ('a' in row) rowOfOld.set(row.a, i)
    if ('b' in row) rowOfNew.set(row.b, i)
  })
  const items: ChangeItem[] = []
  r.rows.forEach((row, i) => {
    if (row.kind === 'deleted')
      items.push({ row: i, side: 'old', y: 0, kind: 'page-deleted', label: `Old page ${row.a + 1} deleted` })
    else if (row.kind === 'inserted')
      items.push({
        row: i,
        side: 'new',
        y: 0,
        kind: 'page-inserted',
        label: `New page ${row.b + 1} inserted`
      })
    else if (row.kind === 'moved')
      items.push({
        row: i,
        side: 'new',
        y: 0,
        kind: 'page-moved',
        label: `Old page ${row.a + 1} moved to page ${row.b + 1}`
      })
  })
  if (mode === 'text') {
    r.text.forEach((c, k) => {
      const spot = c.new[0] ?? null
      const row = spot ? rowOfNew.get(spot.page) : rowOfOld.get(c.old[0]?.page ?? -1)
      if (row === undefined) return
      const side = spot ? 'new' : 'old'
      const y = spot ? top(spot.quads) : top(c.old[0]?.quads)
      items.push({ row, side, y, kind: c.kind, label: describe(c), text: k })
    })
  } else {
    for (const v of r.visual) {
      const row = r.rows[v.row]
      const page = row && 'b' in row ? row.b + 1 : 0
      if (v.sizeChanged) {
        const a = row && 'a' in row ? r.old.sizes[row.a] : undefined
        const b = row && 'b' in row ? r.new.sizes[row.b] : undefined
        const size = (s: typeof a): string =>
          s ? `${Math.round(s.width)} × ${Math.round(s.height)} pt` : '?'
        items.push({
          row: v.row,
          side: 'new',
          y: 0,
          kind: 'size',
          label: `Page ${page}: size ${size(a)} to ${size(b)}`
        })
      }
      if (v.max <= threshold) continue
      const boxes: Rect4[] = regions(v, threshold)
      const n = boxes.length
      items.push({
        row: v.row,
        side: 'new',
        y: Math.min(...boxes.map((b) => b[1])),
        kind: 'visual',
        label: `Page ${page}: ${n} ${n === 1 ? 'area looks' : 'areas look'} different`
      })
    }
  }
  const order = { 'page-deleted': 0, 'page-inserted': 0, 'page-moved': 0, size: 1 } as Record<
    string,
    number | undefined
  >
  return items.sort((p, q) => p.row - q.row || (order[p.kind] ?? 2) - (order[q.kind] ?? 2) || p.y - q.y)
}
