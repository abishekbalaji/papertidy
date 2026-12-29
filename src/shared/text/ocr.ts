/**
 * OCR (M11): what recognition hands to the engine, the options, and the
 * report. Image coordinates are pixels of the page as rendered for OCR
 * (the displayed page, at `dpi`), y down.
 */

export type Box = readonly [number, number, number, number]

export interface OcrWord {
  readonly text: string
  /** In the image that was recognized (after any turning), pixels. */
  readonly bbox: Box
  /** The line's baseline y under this word (same image), pixels. */
  readonly baseline: number
  /** 0–100. */
  readonly confidence: number
}

/** One page's recognition, with how its image relates to the page. */
export interface OcrPage {
  readonly page: number
  /** The rendered page: size in pixels, and the resolution (pixels per inch). */
  readonly width: number
  readonly height: number
  readonly dpi: number
  /**
   * How the recognized image was turned from the render: a quarter turn
   * (auto-rotate: 0, 90, 180, 270 degrees clockwise), then a small angle
   * (deskew: Tesseract's rotateRadians), each about the image's centre.
   */
  readonly quarter: 0 | 90 | 180 | 270
  readonly skew: number
  readonly words: readonly OcrWord[]
  /** Tesseract's page confidence, 0–100. */
  readonly confidence: number
}

/** Pages under this mean confidence are flagged in the report. */
export const LOW_CONFIDENCE = 70

/**
 * Below this, auto-rotate tries the other three orientations. A page lying
 * on its side still scored 55 upright (S56), so the bar is the report's.
 */
export const TRY_ROTATIONS_BELOW = LOW_CONFIDENCE

export const OCR_DPI = 300

/** The languages PaperTidy bundles (Tesseract codes), and their names. */
export const BUNDLED_LANGUAGES: readonly { readonly code: string; readonly name: string }[] = [
  { code: 'eng', name: 'English' },
  { code: 'deu', name: 'German' },
  { code: 'fra', name: 'French' },
  { code: 'spa', name: 'Spanish' },
  { code: 'ita', name: 'Italian' },
  { code: 'por', name: 'Portuguese' },
  { code: 'nld', name: 'Dutch' }
]

/** A language the user added (Preferences > OCR), kept gzipped in userData/tessdata. */
export interface OcrModel {
  readonly code: string
  /** Bytes on disk (gzipped). */
  readonly size: number
}

/** A Tesseract language code as PaperTidy accepts it ("eng", "chi_sim", "script_Latin"…): safe as a file name. */
export function isOcrCode(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{1,31}$/.test(v)
}

/** At most this many languages at once (each adds a model per worker). */
export const MAX_OCR_LANGUAGES = 6

/** Default OCR languages from disk or the renderer: unique codes, 1 to MAX_OCR_LANGUAGES; null if unusable. */
export function sanitizeOcrLanguages(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  const codes = [...new Set(v.filter(isOcrCode))].slice(0, MAX_OCR_LANGUAGES)
  return codes.length > 0 ? codes : null
}

/** The parts of Tesseract's result PaperTidy reads (structural, so tests and the renderer share it). */
interface TessLine {
  readonly baseline: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
  readonly words: readonly {
    readonly text: string
    readonly confidence: number
    readonly bbox: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
  }[]
}
interface TessBlock {
  readonly paragraphs: readonly { readonly lines: readonly TessLine[] }[]
}

/** Tesseract's blocks as PaperTidy's words: each with its line's baseline under it. */
export function wordsFromBlocks(blocks: readonly TessBlock[] | null): OcrWord[] {
  const words: OcrWord[] = []
  for (const b of blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const w of l.words) {
          const bl = l.baseline
          const t = bl.x1 === bl.x0 ? 0 : ((w.bbox.x0 + w.bbox.x1) / 2 - bl.x0) / (bl.x1 - bl.x0)
          words.push({
            text: w.text,
            bbox: [w.bbox.x0, w.bbox.y0, w.bbox.x1, w.bbox.y1],
            baseline: bl.y0 + (bl.y1 - bl.y0) * t,
            confidence: w.confidence
          })
        }
  return words
}
