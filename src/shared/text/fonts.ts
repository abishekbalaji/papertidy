/**
 * Fonts for added content (M8). Three sources:
 * - standard: the PDF standard 14, never embedded (every viewer has them),
 *   text limited to the WinAnsi character set;
 * - bundled: Noto Sans, Serif and Mono, shipped with PaperTidy, embedded (subset);
 * - system: fonts installed on this computer, embedded (subset) when their
 *   licence allows.
 */

export type FontRef =
  | { readonly kind: 'standard'; readonly name: StandardFontName }
  | { readonly kind: 'bundled'; readonly id: BundledFontId }
  | {
      readonly kind: 'system'
      /** As main listed it; main only reads paths from its own scan. */
      readonly path: string
      readonly index: number
      readonly postscriptName: string
    }

export type StandardFontName =
  | 'Helvetica'
  | 'Helvetica-Bold'
  | 'Helvetica-Oblique'
  | 'Helvetica-BoldOblique'
  | 'Times-Roman'
  | 'Times-Bold'
  | 'Times-Italic'
  | 'Times-BoldItalic'
  | 'Courier'
  | 'Courier-Bold'
  | 'Courier-Oblique'
  | 'Courier-BoldOblique'

export type BundledFontId =
  | 'noto-sans'
  | 'noto-sans-bold'
  | 'noto-sans-italic'
  | 'noto-sans-bold-italic'
  | 'noto-serif'
  | 'noto-serif-bold'
  | 'noto-serif-italic'
  | 'noto-serif-bold-italic'
  | 'noto-sans-mono'
  | 'noto-sans-mono-bold'

/** A family as the font menu shows it, with its four styles where it has them. */
export interface FontFamily {
  readonly name: string
  readonly source: 'standard' | 'bundled' | 'system'
  readonly regular: FontRef
  readonly bold?: FontRef
  readonly italic?: FontRef
  readonly boldItalic?: FontRef
}

const std = (name: StandardFontName): FontRef => ({ kind: 'standard', name })
const bun = (id: BundledFontId): FontRef => ({ kind: 'bundled', id })

export const STANDARD_FAMILIES: readonly FontFamily[] = [
  {
    name: 'Helvetica',
    source: 'standard',
    regular: std('Helvetica'),
    bold: std('Helvetica-Bold'),
    italic: std('Helvetica-Oblique'),
    boldItalic: std('Helvetica-BoldOblique')
  },
  {
    name: 'Times',
    source: 'standard',
    regular: std('Times-Roman'),
    bold: std('Times-Bold'),
    italic: std('Times-Italic'),
    boldItalic: std('Times-BoldItalic')
  },
  {
    name: 'Courier',
    source: 'standard',
    regular: std('Courier'),
    bold: std('Courier-Bold'),
    italic: std('Courier-Oblique'),
    boldItalic: std('Courier-BoldOblique')
  }
]

export const BUNDLED_FAMILIES: readonly FontFamily[] = [
  {
    name: 'Noto Sans',
    source: 'bundled',
    regular: bun('noto-sans'),
    bold: bun('noto-sans-bold'),
    italic: bun('noto-sans-italic'),
    boldItalic: bun('noto-sans-bold-italic')
  },
  {
    name: 'Noto Serif',
    source: 'bundled',
    regular: bun('noto-serif'),
    bold: bun('noto-serif-bold'),
    italic: bun('noto-serif-italic'),
    boldItalic: bun('noto-serif-bold-italic')
  },
  {
    name: 'Noto Sans Mono',
    source: 'bundled',
    regular: bun('noto-sans-mono'),
    bold: bun('noto-sans-mono-bold')
  }
]

/** The style of a family to use; falls back to regular when the family lacks it. */
export function familyStyle(f: FontFamily, bold: boolean, italic: boolean): FontRef {
  return (bold && italic ? f.boldItalic : bold ? f.bold : italic ? f.italic : undefined) ?? f.regular
}

/** A stable key for caching a font (and for comparing choices). */
export function fontKey(f: FontRef): string {
  return f.kind === 'standard'
    ? `std:${f.name}`
    : f.kind === 'bundled'
      ? `bun:${f.id}`
      : `sys:${f.path}#${f.index}`
}

/** A system font as main lists it (see main/services/font-catalog.ts). */
export interface SystemFontInfo {
  readonly family: string
  readonly style: string
  readonly weight: number
  readonly italic: boolean
  readonly embeddable: boolean
  readonly path: string
  readonly index: number
  readonly postscriptName: string
}

/**
 * Groups system faces into families with regular, bold, italic and bold
 * italic (the closest weights to 400 and 700). Fonts whose licence forbids
 * embedding are left out.
 */
export function systemFamilies(faces: readonly SystemFontInfo[]): FontFamily[] {
  const by = new Map<string, SystemFontInfo[]>()
  for (const f of faces) {
    if (!f.embeddable) continue
    const list = by.get(f.family) ?? []
    list.push(f)
    by.set(f.family, list)
  }
  const ref = (f: SystemFontInfo): FontRef => ({
    kind: 'system',
    path: f.path,
    index: f.index,
    postscriptName: f.postscriptName
  })
  const pick = (list: SystemFontInfo[], italic: boolean, weight: number): SystemFontInfo | undefined =>
    list
      .filter((f) => f.italic === italic)
      .sort((a, b) => Math.abs(a.weight - weight) - Math.abs(b.weight - weight))[0]
  const out: FontFamily[] = []
  for (const [name, list] of by) {
    const regular = pick(list, false, 400) ?? list[0]
    if (!regular) continue
    const bold = pick(list, false, 700)
    const italic = pick(list, true, 400)
    const boldItalic = pick(list, true, 700)
    out.push({
      name,
      source: 'system',
      regular: ref(regular),
      ...(bold && bold.weight >= 600 ? { bold: ref(bold) } : {}),
      ...(italic ? { italic: ref(italic) } : {}),
      ...(boldItalic && boldItalic.weight >= 600 ? { boldItalic: ref(boldItalic) } : {})
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * WinAnsiEncoding (PDF 32000 annex D): the character set of the standard 14
 * as PaperTidy writes them. Returns the byte for a character, or null.
 */
export function winAnsiByte(ch: string): number | null {
  const c = ch.codePointAt(0) ?? 0
  if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) return c
  return WIN_ANSI_EXTRA.get(c) ?? null
}

/** The 0x80–0x9F block of WinAnsi, by Unicode code point. */
const WIN_ANSI_EXTRA = new Map<number, number>([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f]
])

const WIN_ANSI_BY_BYTE = new Map<number, string>(
  [...WIN_ANSI_EXTRA].map(([u, b]) => [b, String.fromCodePoint(u)])
)

/** The character a WinAnsi byte stands for, or null (unassigned bytes). */
export function winAnsiChar(byte: number): string | null {
  if ((byte >= 0x20 && byte <= 0x7e) || (byte >= 0xa0 && byte <= 0xff)) return String.fromCharCode(byte)
  return WIN_ANSI_BY_BYTE.get(byte) ?? null
}
