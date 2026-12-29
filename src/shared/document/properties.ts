import type { SecurityInfo } from './security'

/**
 * Document properties (M13): what File > Document Properties… shows.
 */

/** The four fields that can be edited (Info and XMP kept in sync). */
export interface EditableMetadata {
  readonly title: string
  readonly author: string
  readonly subject: string
  readonly keywords: string
}

export interface DocumentProperties extends EditableMetadata {
  readonly creator: string
  readonly producer: string
  /** ISO 8601, or null when the document doesn't say (or says something that isn't a date). */
  readonly created: string | null
  readonly modified: string | null
  /** "PDF 1.7". */
  readonly version: string
  readonly hasXmp: boolean
  /** An existing XMP packet PaperTidy can edit in place (false: editing replaces it with a new one). */
  readonly xmpReadable: boolean
  /** Tagged for accessibility (/MarkInfo /Marked, or a structure tree). */
  readonly tagged: boolean
  readonly security: SecurityInfo
}

export interface FontInfo {
  /** The font's name without a subset prefix ("ABCDEF+"). */
  readonly name: string
  /** "TrueType", "Type 1", "Type 0 (CID)", "Type 3"… */
  readonly type: string
  readonly embedded: boolean
  readonly subset: boolean
  /** 0-based pages it is used on (pages and the forms they draw). */
  readonly pages: readonly number[]
}

/** Readable font types by /Subtype. */
export const FONT_TYPES: Readonly<Record<string, string>> = {
  Type1: 'Type 1',
  MMType1: 'Type 1 (multiple master)',
  TrueType: 'TrueType',
  Type0: 'Type 0 (CID)',
  Type3: 'Type 3'
}

/** Merges font lists found in page chunks (the same font, by object number, joins its pages). */
export function mergeFonts(
  into: ReadonlyMap<number, FontInfo>,
  more: readonly (FontInfo & { readonly id: number })[]
): Map<number, FontInfo> {
  const out = new Map(into)
  for (const { id, ...f } of more) {
    const had = out.get(id)
    out.set(id, had ? { ...had, pages: [...new Set([...had.pages, ...f.pages])].sort((a, b) => a - b) } : f)
  }
  return out
}

const NAMED: readonly (readonly [string, number, number])[] = [
  ['Letter', 612, 792],
  ['Legal', 612, 1008],
  ['Tabloid', 792, 1224],
  ['A3', 842, 1191],
  ['A4', 595, 842],
  ['A5', 420, 595],
  ['B5', 499, 709]
]

/** "Letter", "A4 landscape", or the size in inches and millimetres. */
export function pageSizeName(width: number, height: number): string {
  const [w, h] = [Math.min(width, height), Math.max(width, height)]
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1.5
  const named = NAMED.find(([, nw, nh]) => near(w, nw) && near(h, nh))
  const inch = (v: number): string => (Math.round((v / 72) * 100) / 100).toString()
  const mm = (v: number): string => Math.round((v / 72) * 25.4).toString()
  const size = `${inch(width)} × ${inch(height)} in (${mm(width)} × ${mm(height)} mm)`
  if (!named) return size
  return `${named[0]}${width > height ? ' landscape' : ''}, ${size}`
}

/** Pages grouped by size, in order of first appearance: each size with its pages. */
export function groupPageSizes(
  sizes: readonly { readonly width: number; readonly height: number }[]
): { readonly name: string; readonly pages: number[] }[] {
  const groups = new Map<string, number[]>()
  sizes.forEach((s, i) => {
    const key = `${Math.round(s.width)}x${Math.round(s.height)}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  })
  return [...groups].map(([key, pages]) => {
    const [w = 0, h = 0] = key.split('x').map(Number)
    return { name: pageSizeName(w, h), pages }
  })
}

/**
 * Whether the file is linearized ("fast web view"): its first object is a
 * linearization dictionary (ISO 32000-2 annex F), within the first 1024 bytes.
 */
export function isLinearized(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  const first = /\d+\s+\d+\s+obj\s*<<([\s\S]*?)>>/.exec(head)
  return first !== null && /\/Linearized\s+[\d.]+/.test(first[1] ?? '')
}
