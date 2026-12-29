/**
 * Converting and creating (M14, D-037): shared types and limits.
 */

export type PaperName = 'a4' | 'letter' | 'legal'

/** Portrait sizes in points. */
export const PAPER: Readonly<Record<PaperName, readonly [number, number]>> = {
  a4: [595, 842],
  letter: [612, 792],
  legal: [612, 1008]
}

export const PAPER_LABELS: Readonly<Record<PaperName, string>> = {
  a4: 'A4 (210 × 297 mm)',
  letter: 'Letter (8.5 × 11 in)',
  legal: 'Legal (8.5 × 14 in)'
}

/** An image for a page: a file MuPDF reads (PNG, JPEG, JPEG 2000, TIFF, BMP, GIF), or pixels Chromium decoded. */
export type ImageInput =
  | { readonly kind: 'encoded'; readonly bytes: Uint8Array }
  | { readonly kind: 'pixels'; readonly width: number; readonly height: number; readonly rgba: Uint8Array }

export interface ImagePageOptions {
  /** The image's own size (at its resolution), or a paper size (or a page's size, in points) it is fitted into. */
  readonly size: 'fit' | PaperName | { readonly width: number; readonly height: number }
  /** Points on every side. */
  readonly margin: number
  /** Turn the paper to landscape for landscape images. */
  readonly autoOrient: boolean
}

/** File extensions MuPDF opens as images directly. */
export const MUPDF_IMAGE_TYPES = [
  'png',
  'jpg',
  'jpeg',
  'jp2',
  'jpx',
  'j2k',
  'tif',
  'tiff',
  'bmp',
  'gif'
] as const
/** File extensions Chromium decodes for PaperTidy (MuPDF can't). */
export const BROWSER_IMAGE_TYPES = ['webp'] as const

export const MAX_BLANK_PAGES = 500

/**
 * What reads an image, by its first bytes: MuPDF (PNG, JPEG, JPEG 2000,
 * TIFF, BMP, GIF), the browser (WebP), or nothing PaperTidy knows (null).
 */
export function sniffImage(b: Uint8Array): 'mupdf' | 'browser' | null {
  const at = (i: number): number => b[i] ?? -1
  const ascii = (from: number, s: string): boolean =>
    [...Array(s.length).keys()].every((k) => at(from + k) === s.charCodeAt(k))
  if (at(0) === 0x89 && ascii(1, 'PNG')) return 'mupdf'
  if (at(0) === 0xff && at(1) === 0xd8) return 'mupdf'
  if (at(0) === 0xff && at(1) === 0x4f && at(2) === 0xff && at(3) === 0x51) return 'mupdf' // JPEG 2000 codestream
  if (ascii(4, 'jP  ')) return 'mupdf' // JPEG 2000 file
  if (ascii(0, 'II*\0') || ascii(0, 'MM\0*')) return 'mupdf'
  if (ascii(0, 'BM') || ascii(0, 'GIF8')) return 'mupdf'
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'browser'
  return null
}

/** File names for extracted images: "name-p3-2.jpg" (page 3, its second image). */
export function extractedNames(
  base: string,
  images: readonly { readonly page: number; readonly ext: string }[]
): string[] {
  const perPage = new Map<number, number>()
  return images.map((im) => {
    const k = (perPage.get(im.page) ?? 0) + 1
    perPage.set(im.page, k)
    return `${base}-p${im.page}-${k}.${im.ext}`
  })
}

/** File names for page images: "name-page-007.png" (padded to the page count's digits). */
export function pageImageName(base: string, page: number, pageCount: number, ext: string): string {
  return `${base}-page-${String(page + 1).padStart(String(pageCount).length, '0')}.${ext}`
}

/** A file name's base: no extension, and only characters safe in file names. */
export function safeBase(name: string): string {
  // Control characters and those Windows forbids become underscores.
  const plain = Array.from(name.replace(/\.[^.]+$/, ''), (c) => (c < ' ' ? '_' : c)).join('')
  const base = plain.replace(/[\\/:*?"<>|]+/g, '_').trim()
  return base === '' || base.startsWith('.') ? 'document' : base.slice(0, 120)
}

/** HTML to PDF (M14): the printed page. */
export interface HtmlPdfOptions {
  readonly pageSize: 'A4' | 'Letter' | 'Legal'
  readonly landscape: boolean
  /** The browser's default print margins, or none. */
  readonly margins: 'default' | 'none'
  /** Print background colours and images. */
  readonly background: boolean
}

export const DEFAULT_HTML_PDF: HtmlPdfOptions = {
  pageSize: 'A4',
  landscape: false,
  margins: 'default',
  background: true
}

/** An address PaperTidy may load for Create PDF from Web Page: http or https only. Null when it isn't one. */
export function webAddress(input: string): string | null {
  const t = input.trim()
  if (t === '') return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`
  try {
    const u = new URL(withScheme)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '' ? u.href : null
  } catch {
    return null
  }
}

export type ConvertResult =
  | { readonly ok: true; readonly name: string; readonly bytes: ArrayBuffer }
  | { readonly ok: false; readonly cancelled: boolean; readonly message: string }

/** HTML-to-PDF options from the renderer: only known values, else the defaults. */
export function sanitizeHtmlPdfOptions(v: unknown): HtmlPdfOptions {
  const r = v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const size = r['pageSize']
  return {
    pageSize: size === 'A4' || size === 'Letter' || size === 'Legal' ? size : DEFAULT_HTML_PDF.pageSize,
    landscape: r['landscape'] === true,
    margins: r['margins'] === 'none' ? 'none' : 'default',
    background: r['background'] !== false
  }
}
