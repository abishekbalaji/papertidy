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
