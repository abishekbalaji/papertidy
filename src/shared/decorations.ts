import type { FontRef } from './fonts'

/**
 * Page decorations (M8): watermarks, headers and footers, Bates numbers and
 * backgrounds. Folio draws each as a marked form on the page, so it can find
 * and remove its own later. The placement maths here is shared by the
 * engine and the dialogs' previews.
 */

export type Anchor =
  'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right'

export const ANCHORS: readonly Anchor[] = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right'
]

export type DecorationKind = 'Watermark' | 'HeaderFooter' | 'Bates' | 'Background'

export interface TextLook {
  readonly font: FontRef
  /** Points. */
  readonly size: number
  /** RGB 0..1. */
  readonly color: readonly [number, number, number]
}

export interface WatermarkSpec {
  readonly content:
    | ({ readonly kind: 'text'; readonly text: string } & TextLook)
    | {
        readonly kind: 'image'
        /** Width as a fraction of each page's width (0.05–1). */
        readonly scale: number
      }
  /** 0.05–1. */
  readonly opacity: number
  /** Degrees, counter-clockwise as seen (45: rising to the right). */
  readonly rotation: number
  readonly anchor: Anchor
  /** Points, right and down. */
  readonly offset: readonly [number, number]
  /** Under the page's content, or over it. */
  readonly behind: boolean
  /** 0-based pages; null for all. */
  readonly pages: readonly number[] | null
  /** Take out Folio's earlier watermarks first. */
  readonly replace: boolean
}

/** Distance kept from the page edges for anchors other than the centre, in points. */
export const EDGE_MARGIN = 36

/**
 * Where a w × h drawing (scaled by `scale`, turned `ccw` degrees) goes on a
 * W × H page: the centre of its box, in page space (y down).
 */
export function anchorCentre(
  page: { readonly width: number; readonly height: number },
  w: number,
  h: number,
  scale: number,
  ccw: number,
  anchor: Anchor,
  offset: readonly [number, number],
  margin = EDGE_MARGIN
): [number, number] {
  const t = (ccw * Math.PI) / 180
  const bw = scale * (Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t)))
  const bh = scale * (Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t)))
  const col = anchor.endsWith('left') ? 0 : anchor.endsWith('right') ? 2 : 1
  const row = anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 2 : 1
  const x = col === 0 ? margin + bw / 2 : col === 2 ? page.width - margin - bw / 2 : page.width / 2
  const y = row === 0 ? margin + bh / 2 : row === 2 ? page.height - margin - bh / 2 : page.height / 2
  return [x + offset[0], y + offset[1]]
}

/**
 * The page-space matrix that draws a w × h form (y up) centred on (cx, cy),
 * scaled by `scale` and turned `ccw` degrees counter-clockwise as seen.
 * Points are row vectors: [x y 1] × M.
 */
export function drawMatrix(
  cx: number,
  cy: number,
  w: number,
  h: number,
  scale: number,
  ccw: number
): [number, number, number, number, number, number] {
  const t = (ccw * Math.PI) / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  // (u, v) → centred, y flipped to point down, scaled: (s·(u − w/2), −s·(v − h/2)).
  // Then turned counter-clockwise on screen (y down): (x, y) → (x·c + y·s, −x·s + y·c), then moved to the centre.
  const a = scale * c
  const b = -scale * s
  const cc = -scale * s
  const d = -scale * c
  const e = -(w / 2) * a - (h / 2) * cc + cx
  const f = -(w / 2) * b - (h / 2) * d + cy
  return [a, b, cc, d, e, f]
}
