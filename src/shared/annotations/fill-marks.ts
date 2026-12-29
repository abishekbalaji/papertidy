import type { AnnotColor, AnnotSpec, ShapePoint } from '../engine-types'

/** What the Fill & Sign tools place (M7), each with a click. */
export type FillMark = 'text' | 'date' | 'check' | 'cross' | 'dot'

interface Style {
  readonly author: string
  readonly color: AnnotColor
  /** Text size in points; marks are drawn this big. */
  readonly size: number
}

/** Check and cross strokes in a unit box (y down, like page space). */
const CHECK: readonly ShapePoint[] = [
  [0.04, 0.55],
  [0.38, 0.9],
  [0.96, 0.1]
]
const CROSS: readonly (readonly ShapePoint[])[] = [
  [
    [0.1, 0.1],
    [0.9, 0.9]
  ],
  [
    [0.9, 0.1],
    [0.1, 0.9]
  ]
]

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

/**
 * The annotation for a Fill & Sign click at `at` (page space) on a page of
 * `pageSize`. Text starts at the click, its first line centred on it; marks
 * are centred on the click. Everything stays on the page.
 */
export function fillMarkSpec(
  mark: FillMark,
  at: ShapePoint,
  pageSize: { readonly width: number; readonly height: number },
  style: Style,
  text = ''
): AnnotSpec {
  const s = clamp(style.size, 4, 144)
  const base = { author: style.author, color: style.color, opacity: 1 }
  if (mark === 'text' || mark === 'date') {
    // The engine fits the box to the text (typewriter); this is its top-left.
    const x = clamp(at[0], 0, Math.max(0, pageSize.width - s))
    const y = clamp(at[1] - 0.6 * s, 0, Math.max(0, pageSize.height - 1.4 * s))
    return {
      ...base,
      type: 'FreeText',
      rect: [x, y, x + s, y + 1.4 * s],
      contents: text,
      font: 'Helv',
      size: s,
      background: [],
      borderWidth: 0,
      intent: 'FreeTextTypeWriter'
    }
  }
  const box = mark === 'dot' ? s * 0.5 : s
  const x0 = clamp(at[0] - box / 2, 0, Math.max(0, pageSize.width - box))
  const y0 = clamp(at[1] - box / 2, 0, Math.max(0, pageSize.height - box))
  if (mark === 'dot')
    return {
      ...base,
      type: 'Circle',
      rect: [x0, y0, x0 + box, y0 + box],
      borderWidth: 0,
      interiorColor: style.color
    }
  const place = (p: ShapePoint): ShapePoint => [x0 + p[0] * box, y0 + p[1] * box]
  return {
    ...base,
    type: 'Ink',
    borderWidth: Math.max(1, s / 8),
    ink: mark === 'check' ? [CHECK.map(place)] : CROSS.map((stroke) => stroke.map(place))
  }
}

/** Today's date as the user's locale writes it, for the date tool. */
export function todayText(now = new Date(), locale?: string): string {
  return now.toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
}
