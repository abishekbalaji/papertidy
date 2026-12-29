// Printing (M17, D-040): options, paper and the layout of each page on a
// sheet. PaperTidy lays sheets out itself, so mixed page sizes don't matter to
// the printer: every sheet is the chosen paper.

export type PrintPaper = 'Letter' | 'Legal' | 'Tabloid' | 'A3' | 'A4' | 'A5'

/** Paper sizes in points, portrait. */
export const PRINT_PAPER: Readonly<Record<PrintPaper, { readonly width: number; readonly height: number }>> =
  {
    Letter: { width: 612, height: 792 },
    Legal: { width: 612, height: 1008 },
    Tabloid: { width: 792, height: 1224 },
    A3: { width: 842, height: 1191 },
    A4: { width: 595, height: 842 },
    A5: { width: 420, height: 595 }
  }

export const PRINT_PAPERS: readonly PrintPaper[] = ['Letter', 'Legal', 'Tabloid', 'A3', 'A4', 'A5']

/** "Fit" keeps pages this far (0.25 in) from the paper's edges, where printers often can't print. */
export const FIT_MARGIN = 18

export type PrintScale =
  | { readonly mode: 'fit' }
  | { readonly mode: 'actual' }
  | { readonly mode: 'custom'; readonly percent: number }

export interface PrintOptions {
  /** The printer's system name; '' for the system default. */
  readonly printer: string
  readonly copies: number
  readonly collate: boolean
  readonly paper: PrintPaper
  readonly landscape: boolean
  readonly scale: PrintScale
  /** Turn a page whose orientation doesn't match the paper. */
  readonly autoRotate: boolean
  readonly center: boolean
  /** Comments and markup (annotations other than form fields). */
  readonly annotations: boolean
  /** Form fields and their values. */
  readonly forms: boolean
  readonly grayscale: boolean
  /** Print pages as pictures (a fallback for printers that struggle with vector pages). */
  readonly asImage: boolean
  readonly dpi: 300 | 600
}

export const DEFAULT_PRINT: PrintOptions = {
  printer: '',
  copies: 1,
  collate: true,
  paper: 'Letter',
  landscape: false,
  scale: { mode: 'fit' },
  autoRotate: true,
  center: true,
  annotations: true,
  forms: true,
  grayscale: false,
  asImage: false,
  dpi: 300
}

export const MAX_COPIES = 999
/** "Low resolution only" printing (a document's permissions) prints pictures at this resolution. */
export const LOW_RES_DPI = 150

/** Known values only (options come over IPC and from settings). */
export function sanitizePrintOptions(raw: unknown): PrintOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_PRINT
  const bool = (k: keyof PrintOptions, def: boolean): boolean => (typeof o[k] === 'boolean' ? o[k] : def)
  const s = (o.scale && typeof o.scale === 'object' ? o.scale : {}) as Record<string, unknown>
  const percent = typeof s.percent === 'number' && Number.isFinite(s.percent) ? Math.round(s.percent) : 100
  const scale: PrintScale =
    s.mode === 'actual'
      ? { mode: 'actual' }
      : s.mode === 'custom'
        ? { mode: 'custom', percent: Math.min(400, Math.max(10, percent)) }
        : { mode: 'fit' }
  const copies = typeof o.copies === 'number' && Number.isFinite(o.copies) ? Math.round(o.copies) : 1
  return {
    printer: typeof o.printer === 'string' ? o.printer.slice(0, 500) : '',
    copies: Math.min(MAX_COPIES, Math.max(1, copies)),
    collate: bool('collate', d.collate),
    paper: PRINT_PAPERS.includes(o.paper as PrintPaper) ? (o.paper as PrintPaper) : d.paper,
    landscape: bool('landscape', d.landscape),
    scale,
    autoRotate: bool('autoRotate', d.autoRotate),
    center: bool('center', d.center),
    annotations: bool('annotations', d.annotations),
    forms: bool('forms', d.forms),
    grayscale: bool('grayscale', d.grayscale),
    asImage: bool('asImage', d.asImage),
    dpi: o.dpi === 600 ? 600 : 300
  }
}

/** The sheet's size in points, as it will be printed (landscape turns the paper). */
export function sheetSize(o: Pick<PrintOptions, 'paper' | 'landscape'>): { width: number; height: number } {
  const p = PRINT_PAPER[o.paper]
  return o.landscape ? { width: p.height, height: p.width } : { ...p }
}

/**
 * Where a page goes on its sheet: turned a quarter clockwise or not, scaled,
 * and its top-left (after turning) at (x, y) in points from the sheet's
 * top-left. Fit keeps FIT_MARGIN clear; actual and custom sizes may run off
 * the sheet (it's cut there).
 */
export interface SheetPlacement {
  readonly rotate: 0 | 90
  readonly scale: number
  readonly x: number
  readonly y: number
}

export function placePage(
  page: { readonly width: number; readonly height: number },
  sheet: { readonly width: number; readonly height: number },
  o: Pick<PrintOptions, 'scale' | 'autoRotate' | 'center'>
): SheetPlacement {
  const pageWide = page.width > page.height
  const sheetWide = sheet.width > sheet.height
  const rotate: 0 | 90 = o.autoRotate && page.width !== page.height && pageWide !== sheetWide ? 90 : 0
  const [w, h] = rotate ? [page.height, page.width] : [page.width, page.height]
  const m = o.scale.mode === 'fit' ? FIT_MARGIN : 0
  const scale =
    o.scale.mode === 'fit'
      ? Math.min((sheet.width - 2 * m) / w, (sheet.height - 2 * m) / h)
      : o.scale.mode === 'actual'
        ? 1
        : o.scale.percent / 100
  const x = o.center ? (sheet.width - w * scale) / 2 : m
  const y = o.center ? (sheet.height - h * scale) / 2 : m
  return { rotate, scale, x, y }
}

/**
 * The paper to suggest: the first page's own standard size (either way
 * round), else Letter where the system uses it (US, Canada, Mexico, the
 * Philippines, Chile, Colombia, Venezuela) and A4 elsewhere.
 */
export function defaultPaper(first: { width: number; height: number } | null, locale: string): PrintPaper {
  if (first) {
    const [a, b] = [Math.min(first.width, first.height), Math.max(first.width, first.height)]
    for (const name of PRINT_PAPERS) {
      const p = PRINT_PAPER[name]
      if (Math.abs(p.width - a) <= 3 && Math.abs(p.height - b) <= 3) return name
    }
  }
  const region = locale.split(/[-_]/)[1]?.toUpperCase() ?? ''
  return ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE'].includes(region) ? 'Letter' : 'A4'
}

/** One page made for printing: vector SVG, or a PNG picture; its size in points. */
export type PrintedPage =
  | { readonly kind: 'svg'; readonly svg: string; readonly width: number; readonly height: number }
  | { readonly kind: 'png'; readonly png: Uint8Array; readonly width: number; readonly height: number }

/** A page file the print window shows: its name in the job's folder and its size in points. */
export interface SheetPage {
  readonly file: string
  readonly width: number
  readonly height: number
}

const num = (n: number): string => String(Math.round(n * 1000) / 1000)

/**
 * The print window's document: one CSS page per sheet, exactly the paper's
 * size with no margin, each page placed by `placePage` (S75: Chromium keeps
 * SVG pages vector). No scripts; only the job's own files.
 */
export function printHtml(pages: readonly SheetPage[], o: PrintOptions): string {
  const sheet = sheetSize(o)
  const body = pages.map((p) => {
    const at = placePage(p, sheet, o)
    const t =
      at.rotate === 90
        ? `translate(${num(at.x + p.height * at.scale)}pt, ${num(at.y)}pt) rotate(90deg) scale(${num(at.scale)})`
        : `translate(${num(at.x)}pt, ${num(at.y)}pt) scale(${num(at.scale)})`
    const file = encodeURIComponent(p.file)
    return `<div class="sheet"><img src="${file}" alt="" style="width:${num(p.width)}pt;height:${num(p.height)}pt;transform:${t}"></div>`
  })
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'">
<style>
@page { size: ${num(sheet.width)}pt ${num(sheet.height)}pt; margin: 0 }
html, body { margin: 0; padding: 0; background: #fff }
.sheet { position: relative; width: ${num(sheet.width)}pt; height: ${num(sheet.height)}pt; overflow: hidden; break-after: page }
.sheet:last-child { break-after: auto }
.sheet img { position: absolute; left: 0; top: 0; transform-origin: 0 0 }
</style></head><body>${body.join('')}</body></html>`
}
