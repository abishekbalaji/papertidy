/** Standard paper sizes in points, portrait (M5: blank pages, resize, N-up). */
export const PAPER_SIZES = {
  A3: { label: 'A3', width: 841.89, height: 1190.55 },
  A4: { label: 'A4', width: 595.28, height: 841.89 },
  A5: { label: 'A5', width: 419.53, height: 595.28 },
  Letter: { label: 'Letter', width: 612, height: 792 },
  Legal: { label: 'Legal', width: 612, height: 1008 },
  Tabloid: { label: 'Tabloid', width: 792, height: 1224 }
} as const

export type PaperName = keyof typeof PAPER_SIZES

export const PAPER_NAMES = Object.keys(PAPER_SIZES) as PaperName[]

export type Orientation = 'portrait' | 'landscape'

export function paperSize(name: PaperName, orientation: Orientation): { width: number; height: number } {
  const { width, height } = PAPER_SIZES[name]
  return orientation === 'portrait' ? { width, height } : { width: height, height: width }
}

/** Units for typing sizes and margins. */
export const UNITS = { pt: 1, mm: 72 / 25.4, in: 72 } as const
export type Unit = keyof typeof UNITS

export const toPoints = (value: number, unit: Unit): number => value * UNITS[unit]
export const fromPoints = (pt: number, unit: Unit): number => pt / UNITS[unit]

/** The paper a size matches (within 1 pt, either orientation), if any. */
export function matchPaper(
  width: number,
  height: number
): { name: PaperName; orientation: Orientation } | null {
  for (const name of PAPER_NAMES) {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const p = paperSize(name, orientation)
      if (Math.abs(p.width - width) < 1 && Math.abs(p.height - height) < 1) return { name, orientation }
    }
  }
  return null
}
