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
  /** The image's own size (at its resolution), or a paper size it is fitted into. */
  readonly size: 'fit' | PaperName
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
/** File extensions Chromium decodes for Folio (MuPDF can't). */
export const BROWSER_IMAGE_TYPES = ['webp'] as const

export const MAX_BLANK_PAGES = 500
