/**
 * Optimize and compress (M12): what a file is made of, and the options.
 */

export const SIZE_CATEGORIES = ['images', 'fonts', 'content', 'metadata', 'other'] as const
export type SizeCategory = (typeof SIZE_CATEGORIES)[number]

/** Bytes per category; they add up to `total`, the file's size. */
export interface SizeBreakdown {
  readonly total: number
  readonly bytes: Readonly<Record<SizeCategory, number>>
  readonly images: number
  readonly fonts: number
}

export const SIZE_LABELS: Readonly<Record<SizeCategory, string>> = {
  images: 'Images',
  fonts: 'Fonts',
  content: 'Page content',
  metadata: 'Metadata',
  other: 'Structure and other'
}

/** How images are made smaller (lossy). */
export interface ImageSettings {
  /** Images above this effective resolution (dpi) are downsampled… */
  readonly downsampleAbove: number
  /** …to this resolution. */
  readonly targetDpi: number
  /** JPEG quality, 10–95. */
  readonly jpegQuality: number
}

export type PresetName = 'lossless' | 'high' | 'balanced' | 'smallest'

/** The presets' image settings (null: lossless, images untouched). */
export const PRESETS: Readonly<Record<PresetName, ImageSettings | null>> = {
  lossless: null,
  high: { downsampleAbove: 450, targetDpi: 300, jpegQuality: 85 },
  balanced: { downsampleAbove: 225, targetDpi: 150, jpegQuality: 75 },
  smallest: { downsampleAbove: 150, targetDpi: 100, jpegQuality: 55 }
}

export const PRESET_LABELS: Readonly<Record<PresetName | 'custom', string>> = {
  lossless: 'Lossless (no quality loss)',
  high: 'High quality',
  balanced: 'Balanced',
  smallest: 'Smallest file',
  custom: 'Custom'
}

export interface OptimizeOptions {
  /** Null keeps images as they are (lossless). */
  readonly images: ImageSettings | null
  /** Images and simple colours in page content become grey. */
  readonly grayscale: boolean
}

export const DPI_RANGE = [50, 1200] as const
export const QUALITY_RANGE = [10, 95] as const

/** Whether custom image settings are usable; a readable problem otherwise. */
export function imageSettingsProblem(s: ImageSettings): string | null {
  const [lo, hi] = DPI_RANGE
  const [qlo, qhi] = QUALITY_RANGE
  const int = (n: number): boolean => Number.isInteger(n)
  if (!int(s.targetDpi) || s.targetDpi < lo || s.targetDpi > hi)
    return `The resolution must be ${lo}–${hi} dpi.`
  if (!int(s.downsampleAbove) || s.downsampleAbove < s.targetDpi || s.downsampleAbove > hi)
    return `Downsample images above at least ${s.targetDpi} dpi (and at most ${hi}).`
  if (!int(s.jpegQuality) || s.jpegQuality < qlo || s.jpegQuality > qhi)
    return `The JPEG quality must be ${qlo}–${qhi}.`
  return null
}

/** Why an image was left as it was. */
export type ImageSkip =
  'bilevel' | 'mask' | 'indexed' | 'colorspace' | 'elsewhere' | 'inline' | 'notSmaller' | 'unreadable'

export const IMAGE_SKIP_LABELS: Readonly<Record<ImageSkip, string>> = {
  bilevel: 'black-and-white images (kept sharp)',
  mask: 'images with a colour-key or shared mask',
  indexed: 'images with few colours (kept lossless)',
  colorspace: 'images in special colour spaces (spot colours, Lab)',
  elsewhere: 'images in comments, patterns or text (their drawn size is unknown)',
  inline: 'small images inside page content',
  notSmaller: 'images already as small as PaperTidy can make them',
  unreadable: 'images PaperTidy couldn’t read'
}

export interface ImageCounts {
  readonly downsampled: number
  readonly recompressed: number
  readonly grayed: number
  readonly skipped: Readonly<Partial<Record<ImageSkip, number>>>
}

export interface OptimizeReport {
  readonly before: SizeBreakdown
  readonly after: SizeBreakdown
  readonly images: ImageCounts
  readonly resourcesRemoved: number
  /** Grayscale: colours changed in page content, and colours left (shadings, spot colours, patterns). */
  readonly colors: { readonly changed: number; readonly kept: number }
  /** False when the result wasn't smaller: the document is left as it was. */
  readonly smaller: boolean
}

/** What Optimize… starts with: the last choices, kept in the settings. */
export interface OptimizeSettings {
  readonly preset: PresetName | 'custom'
  readonly custom: ImageSettings
  readonly grayscale: boolean
}

export const DEFAULT_OPTIMIZE_SETTINGS: OptimizeSettings = {
  preset: 'balanced',
  custom: { downsampleAbove: 225, targetDpi: 150, jpegQuality: 75 },
  grayscale: false
}

const PRESET_NAMES: readonly (PresetName | 'custom')[] = [
  'lossless',
  'high',
  'balanced',
  'smallest',
  'custom'
]

/** Optimize settings from disk or the renderer; null if unusable. */
export function sanitizeOptimizeSettings(v: unknown): OptimizeSettings | null {
  if (v === null || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const preset = PRESET_NAMES.find((p) => p === r['preset'])
  const c =
    r['custom'] !== null && typeof r['custom'] === 'object' ? (r['custom'] as Record<string, unknown>) : {}
  const custom: ImageSettings = {
    downsampleAbove: typeof c['downsampleAbove'] === 'number' ? c['downsampleAbove'] : NaN,
    targetDpi: typeof c['targetDpi'] === 'number' ? c['targetDpi'] : NaN,
    jpegQuality: typeof c['jpegQuality'] === 'number' ? c['jpegQuality'] : NaN
  }
  if (!preset || typeof r['grayscale'] !== 'boolean') return null
  return {
    preset,
    custom: imageSettingsProblem(custom) === null ? custom : DEFAULT_OPTIMIZE_SETTINGS.custom,
    grayscale: r['grayscale']
  }
}

/** The options a choice of preset (or custom settings) and grayscale stands for. */
export function optionsFor(s: OptimizeSettings): OptimizeOptions {
  return { images: s.preset === 'custom' ? s.custom : PRESETS[s.preset], grayscale: s.grayscale }
}

/** "9.2 MB", "231 KB", "1,349 bytes". */
export function formatSize(bytes: number): string {
  if (bytes < 10_000) return `${bytes.toLocaleString('en-US')} bytes`
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`
}
