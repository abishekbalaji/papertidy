import type { FontRef } from '../text/fonts'

/**
 * Page decorations (M8): watermarks, headers and footers, Bates numbers and
 * backgrounds. PaperTidy draws each as a marked form on the page, so it can find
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
  /** Take out PaperTidy's earlier watermarks first. */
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

/** Where header and footer text goes: three slots at the top, three at the bottom. */
export type Slot =
  'headerLeft' | 'headerCenter' | 'headerRight' | 'footerLeft' | 'footerCenter' | 'footerRight'

export const SLOTS: readonly Slot[] = [
  'headerLeft',
  'headerCenter',
  'headerRight',
  'footerLeft',
  'footerCenter',
  'footerRight'
]

export interface Margins {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}

/** Bates numbering (M8): prefix + number padded to `digits` + suffix, counting on across files. */
export interface BatesSpec {
  readonly prefix: string
  readonly suffix: string
  /** The number of the first page this run numbers. */
  readonly start: number
  readonly digits: number
}

/** Text on each chosen page in some of the six slots (headers and footers, page numbers, Bates). */
export interface PageTextSpec {
  readonly slots: Readonly<Partial<Record<Slot, string>>>
  readonly look: TextLook
  readonly margins: Margins
  /** 0-based pages; null for all. */
  readonly pages: readonly number[] | null
  /** {page} on the first chosen page. */
  readonly startNumber: number
  /** Take out PaperTidy's earlier ones of the same kind first. */
  readonly replace: boolean
  /** For {filename} and {date}. */
  readonly fileName: string
  readonly date: string
  readonly bates?: BatesSpec
}

/**
 * Fills a template's tokens: {page}, {total}, {date}, {filename} and
 * {bates}. Unknown tokens stay as typed.
 */
export function expandTemplate(
  template: string,
  values: {
    readonly page: number
    readonly total: number
    readonly date: string
    readonly fileName: string
    readonly bates?: string
  }
): string {
  return template.replace(/\{(page|total|date|filename|bates)\}/gi, (whole: string, token: string) => {
    switch (token.toLowerCase()) {
      case 'page':
        return String(values.page)
      case 'total':
        return String(values.total)
      case 'date':
        return values.date
      case 'filename':
        return values.fileName
      default:
        return values.bates ?? whole
    }
  })
}

/** A Bates number: prefix, the number zero-padded to `digits`, suffix. */
export function batesNumber(b: BatesSpec, n: number): string {
  return `${b.prefix}${String(n).padStart(b.digits, '0')}${b.suffix}`
}

/** The centre (page space, y down) of a w × h block of text in a slot, inside the margins. */
export function slotCentre(
  page: { readonly width: number; readonly height: number },
  slot: Slot,
  w: number,
  h: number,
  m: Margins
): [number, number] {
  const header = slot.startsWith('header')
  const y = header ? m.top + h / 2 : page.height - m.bottom - h / 2
  const x = slot.endsWith('Left')
    ? m.left + w / 2
    : slot.endsWith('Right')
      ? page.width - m.right - w / 2
      : page.width / 2
  return [x, y]
}

/**
 * The text each chosen page gets, by slot (tokens filled in). The page
 * numbers count from `startNumber` on the first chosen page; Bates numbers
 * from their own start.
 */
export function pageTexts(spec: PageTextSpec, pageCount: number): Map<number, Map<Slot, string>> {
  const pages = spec.pages ?? Array.from({ length: pageCount }, (_, k) => k)
  const out = new Map<number, Map<Slot, string>>()
  pages.forEach((p, i) => {
    const values = {
      page: spec.startNumber + i,
      total: pageCount,
      date: spec.date,
      fileName: spec.fileName,
      ...(spec.bates ? { bates: batesNumber(spec.bates, spec.bates.start + i) } : {})
    }
    const slots = new Map<Slot, string>()
    for (const slot of SLOTS) {
      const t = spec.slots[slot]
      if (t && t.trim() !== '') slots.set(slot, expandTemplate(t, values))
    }
    out.set(p, slots)
  })
  return out
}

/** Every character the texts will need (for a font check before running). */
export function pageTextCharacters(spec: PageTextSpec, pageCount: number): string {
  const all = new Set<string>()
  for (const slots of pageTexts(spec, pageCount).values())
    for (const t of slots.values()) for (const ch of t) all.add(ch)
  return [...all].join('')
}

export interface BackgroundSpec {
  readonly content:
    | { readonly kind: 'color'; readonly color: readonly [number, number, number] }
    | {
        readonly kind: 'image'
        /** Cover the whole page (stretched), or fit inside it, centred, proportions kept. */
        readonly mode: 'stretch' | 'fit'
      }
  /** 0.05–1. */
  readonly opacity: number
  /** 0-based pages; null for all. */
  readonly pages: readonly number[] | null
  readonly replace: boolean
}

/**
 * The page-space matrix that draws a unit square (y up) over a W × H page:
 * the whole page (stretched), or the largest box of aspect `aspect` (w / h)
 * that fits, centred.
 */
export function backgroundMatrix(
  page: { readonly width: number; readonly height: number },
  mode: 'stretch' | 'fit',
  aspect = 1
): [number, number, number, number, number, number] {
  let w = page.width
  let h = page.height
  if (mode === 'fit') {
    w = Math.min(page.width, page.height * aspect)
    h = w / aspect
  }
  const x = (page.width - w) / 2
  const y = (page.height - h) / 2
  // (u, v) → (x + u·w, y + (1 − v)·h)
  return [w, 0, 0, -h, x, y + h]
}
