/**
 * Redaction and sanitize (M10): options, the report, and helpers shared by
 * the engine and the renderer.
 */

/** How an apply treats what lies under the marks (beyond text, which always goes). */
export interface ApplyOptions {
  /** The box drawn where content was removed, RGB 0..1. */
  readonly fill: readonly [number, number, number]
  /** Text drawn in each box, e.g. "REDACTED"; null for none. */
  readonly label: string | null
  /** Pictures: remove only the covered pixels, or every picture a mark touches. */
  readonly images: 'pixels' | 'whole'
  /** Vector art: remove paths a mark covers completely, or every path it touches. */
  readonly lineArt: 'covered' | 'touched'
}

export const DEFAULT_APPLY: ApplyOptions = {
  fill: [0, 0, 0],
  label: null,
  images: 'pixels',
  lineArt: 'covered'
}

/** Sanitize: each part optional. Old revisions are always discarded (the output is rewritten). */
export interface SanitizeOptions {
  /** Info dictionary, XMP, object-level /Metadata and private application data (/PieceInfo). */
  readonly metadata: boolean
  /** Text a reader can't see: invisible, white on white, covered, or off the page. */
  readonly hiddenText: boolean
  /** Attached files, and attachment annotations. */
  readonly attachments: boolean
  /** JavaScript and actions that run or open things; links to pages and web addresses stay. */
  readonly scripts: boolean
  /** Comments and markup (links, form fields and redaction marks stay). */
  readonly comments: boolean
  /** Layers that are off: their content, and the layers themselves. */
  readonly hiddenLayers: boolean
}

export const NO_SANITIZE: SanitizeOptions = {
  metadata: false,
  hiddenText: false,
  attachments: false,
  scripts: false,
  comments: false,
  hiddenLayers: false
}

/** Where a checked string was still found after applying. */
export interface Remaining {
  readonly text: string
  /** "page 3", "a comment on page 2", "document properties", "the file's bytes"… */
  readonly where: string
}

/** What an apply and sanitize did, and the verification of it. */
export interface RedactionReport {
  /** Marks applied, and on how many pages. */
  readonly marks: number
  readonly pages: number
  /** Annotations and form fields removed because a mark covered them. */
  readonly annotationsRemoved: number
  /** What sanitize removed, by part (counts; 0 when the part wasn't chosen or found nothing). */
  readonly sanitized: Readonly<Record<keyof SanitizeOptions, number>>
  /** Hidden characters left because visible text covers them (removing them would remove it too). */
  readonly hiddenKept: number
  /** The marked strings checked afterwards. */
  readonly checked: readonly string[]
  /** Anything of them still found, and where. Empty means verified. */
  readonly remaining: readonly Remaining[]
}

/** The strings worth checking: trimmed, at least 3 characters, each once. */
export function checkable(strings: Iterable<string>): string[] {
  const out = new Set<string>()
  for (const s of strings) {
    const t = s.replace(/\s+/g, ' ').trim()
    if (t.length >= 3) out.add(t)
  }
  return [...out]
}

/** UTF-16BE bytes of `s` (how PDF text strings with non-Latin characters are stored). */
export function utf16be(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2)
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    out[2 * i] = c >> 8
    out[2 * i + 1] = c & 0xff
  }
  return out
}

/** The first index of `needle` in `hay`, or -1. */
export function indexOfBytes(hay: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0) return 0
  const first = needle[0]
  outer: for (
    let i = hay.indexOf(first ?? 0);
    i >= 0 && i <= hay.length - needle.length;
    i = hay.indexOf(first ?? 0, i + 1)
  ) {
    for (let k = 1; k < needle.length; k++) if (hay[i + k] !== needle[k]) continue outer
    return i
  }
  return -1
}
