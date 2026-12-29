import type * as Mupdf from 'mupdf'
import { OCR_DPI, type OcrPage, type OcrWord } from '../../shared/text/ocr'
import { mupdfModule } from '../annotations/annotations'
import { appendToPage } from '../content/content-objects'
import { invertMatrix, transformPoint, type Matrix } from '../content/gstate'
import { addResource, ownResources, readPageContent, writePageContent } from '../content/page-content'

/**
 * OCR (M11): the images recognition reads, and the invisible text layer
 * written back. The layer is a Form XObject marked /FolioOCR drawn over the
 * page (the page's own content, the scanned image, is untouched): each
 * word in text render mode 3 (invisible), on its baseline, stretched
 * (Tz) to its box, in Tesseract's glyphless font, so search, selection and
 * copy land on the words.
 */

type Pt = [number, number]

/** Pages with no text at all (scans): nothing in their structured text but white space. */
export function pagesWithoutText(doc: Mupdf.PDFDocument): number[] {
  const out: number[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const page = doc.loadPage(i)
    try {
      if (!page.toStructuredText('').asText().trim()) out.push(i)
    } finally {
      page.destroy()
    }
  }
  return out
}

/**
 * The page rendered for recognition: grey, at `dpi`, as it is displayed
 * (rotation and crop applied). `contrast` stretches the grey range so
 * faint ink on grey paper becomes black on white.
 */
export function renderForOcr(
  page: Mupdf.Page,
  opts: { readonly dpi?: number; readonly contrast?: boolean; readonly quarter?: 0 | 90 | 180 | 270 } = {}
): { png: Uint8Array; width: number; height: number; dpi: number } {
  const M = mupdfModule()
  const dpi = opts.dpi ?? OCR_DPI
  const s = dpi / 72
  // The size of the render itself (before any quarter turn), which word boxes map back to.
  const [x0, y0, x1, y1] = page.getBounds()
  const width = Math.round((x1 - x0) * s)
  const height = Math.round((y1 - y0) * s)
  // Turned clockwise by `quarter` on screen (device space is y down, so a positive angle turns clockwise).
  const m = M.Matrix.concat(M.Matrix.scale(s, s), M.Matrix.rotate(opts.quarter ?? 0))
  const pm = page.toPixmap(m, M.ColorSpace.DeviceGray, false, false)
  try {
    if (opts.contrast) stretch(pm.getPixels())
    return { png: pm.asPNG().slice(), width, height, dpi }
  } finally {
    pm.destroy()
  }
}

/**
 * Contrast boost (in place): the paper (the median grey) becomes white and
 * the darkest ink (the 0.1st percentile) black. Anchored on the paper, not
 * on percentiles of both ends: text often covers under 1 % of a page, and a
 * 1st–99th stretch would then blow the paper's noise up to full range.
 */
export function stretch(px: Uint8Array | Uint8ClampedArray): void {
  const hist = new Array<number>(256).fill(0)
  for (const v of px) hist[v] = (hist[v] ?? 0) + 1
  const cut = px.length * 0.001
  let lo = 0
  for (let acc = 0; lo < 255 && acc + (hist[lo] ?? 0) <= cut; lo++) acc += hist[lo] ?? 0
  let hi = 0
  for (let acc = hist[0] ?? 0; hi < 255 && acc < px.length / 2;) acc += hist[++hi] ?? 0
  if (hi - lo < 8) return
  const k = 255 / (hi - lo)
  for (let i = 0; i < px.length; i++) px[i] = Math.max(0, Math.min(255, Math.round(((px[i] ?? 0) - lo) * k)))
}

/**
 * Recognized-image pixels → render pixels: undoes the small turn (deskew)
 * and the quarter turn, each about its image's centre.
 */
export function toRender(
  o: Pick<OcrPage, 'width' | 'height' | 'quarter' | 'skew'>
): (x: number, y: number) => Pt {
  const turned = o.quarter === 90 || o.quarter === 270
  // The image recognition saw, before the small turn: the render turned a quarter.
  const qw = turned ? o.height : o.width
  const qh = turned ? o.width : o.height
  const cos = Math.cos(o.skew)
  const sin = Math.sin(o.skew)
  return (x, y) => {
    // Undo the small turn about the centre (Tesseract turned the image by `skew`).
    const dx = x - qw / 2
    const dy = y - qh / 2
    const ux = qw / 2 + dx * cos + dy * sin
    const uy = qh / 2 - dx * sin + dy * cos
    // Undo the quarter turn (clockwise by `quarter`).
    switch (o.quarter) {
      case 90:
        return [uy, o.height - ux]
      case 180:
        return [o.width - ux, o.height - uy]
      case 270:
        return [o.width - uy, ux]
      default:
        return [ux, uy]
    }
  }
}

/** Tesseract's glyphless font, from one of its text-only PDFs, grafted into `doc`; and its default width (em). */
export function graftOcrFont(
  doc: Mupdf.PDFDocument,
  tessPdf: Uint8Array
): { font: Mupdf.PDFObject; width: number } {
  const M = mupdfModule()
  const src = M.Document.openDocument(tessPdf, 'application/pdf').asPDF()
  if (!src) throw new Error('not a PDF')
  try {
    const fonts: Mupdf.PDFObject[] = []
    src
      .findPage(0)
      .get('Resources', 'Font')
      .forEach((f) => {
        fonts.push(f)
      })
    const found = fonts[0]
    if (!found) throw new Error('Tesseract’s PDF has no font')
    const desc = found.get('DescendantFonts').get(0)
    const dw = desc.get('DW')
    const width = dw.isNumber() ? dw.asNumber() / 1000 : 1
    return { font: doc.graftObject(found), width }
  } finally {
    src.destroy()
  }
}

const fmt = (v: number): string => (Math.abs(v) < 1e-9 ? '0' : String(Math.round(v * 1000) / 1000))

/** UTF-16BE code units in hex: the glyphless font's codes (Identity-H, CID = code unit). */
function hex(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) out += s.charCodeAt(i).toString(16).padStart(4, '0')
  return out
}

/** The text-showing operations for a page's words, in PDF user space. */
export function layerContent(
  ocr: OcrPage,
  pageTransform: Matrix,
  pageOrigin: Pt,
  fontWidth: number,
  fontName = 'FOcr'
): string {
  const s = ocr.dpi / 72
  const back = toRender(ocr)
  const inv = invertMatrix(pageTransform)
  const toUser = (x: number, y: number): Pt => {
    const [rx, ry] = back(x, y)
    return transformPoint(inv, rx / s + pageOrigin[0], ry / s + pageOrigin[1])
  }
  const ops: string[] = ['BT', '3 Tr']
  // Words in reading order, a space after each word but the last on its line.
  ocr.words.forEach((w: OcrWord, i) => {
    const text = w.text.trim()
    if (!text) return
    const next = ocr.words[i + 1]
    const sameLine =
      next !== undefined && Math.abs(next.baseline - w.baseline) < (w.bbox[3] - w.bbox[1]) * 0.5
    const shown = sameLine ? `${text} ` : text
    const [x0, y0, x1] = w.bbox
    const p0 = toUser(x0, w.baseline)
    const p1 = toUser(x1, w.baseline)
    const top = toUser(x0, y0)
    const dx = p1[0] - p0[0]
    const dy = p1[1] - p0[1]
    const len = Math.hypot(dx, dy)
    if (len < 0.1) return
    // The size: the word's height above its baseline (capitals and ascenders), at least 1 pt.
    const size = Math.max(1, Math.hypot(top[0] - p0[0], top[1] - p0[1]) * 1.15)
    const natural = text.length * fontWidth * size
    const tz = Math.max(1, (len / natural) * 100)
    ops.push(
      `/${fontName} ${fmt(size)} Tf ${fmt(tz)} Tz ${fmt(dx / len)} ${fmt(dy / len)} ${fmt(-dy / len)} ${fmt(dx / len)} ${fmt(p0[0])} ${fmt(p0[1])} Tm <${hex(shown)}> Tj`
    )
  })
  ops.push('ET')
  return ops.join('\n')
}

/** Whether an XObject is one of PaperTidy's OCR layers. */
const isOcrLayer = (o: Mupdf.PDFObject): boolean => o.isDictionary() && !o.get('FolioOCR').isNull()

/**
 * Writes a page's OCR layer: a Form XObject marked /FolioOCR, drawn over
 * the page. `font` is the grafted glyphless font (graftOcrFont).
 */
export function writeOcrLayer(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ocr: OcrPage,
  font: { readonly font: Mupdf.PDFObject; readonly width: number }
): void {
  const page = doc.loadPage(pageIndex)
  const [bx0, by0] = page.getBounds()
  const transform = page.getTransform()
  const content = layerContent(ocr, transform, [bx0, by0], font.width)
  const box = doc.findPage(pageIndex).getInheritable('MediaBox')
  const form = doc.addStream(content, {
    Type: doc.newName('XObject'),
    Subtype: doc.newName('Form'),
    BBox: box,
    Resources: { Font: { FOcr: font.font } },
    FolioOCR: doc.addObject({ Words: ocr.words.length, Confidence: Math.round(ocr.confidence) })
  })
  const name = addResource(doc, pageIndex, 'XObject', 'FolioOCR', form)
  appendToPage(doc, pageIndex, `q /${name} Do Q\n`)
}

/**
 * Removes earlier text layers from a page before OCR runs again (force
 * redo): PaperTidy's own (the Do of a /FolioOCR form), and any invisible text
 * (render mode 3 or 7) in the page's content, as other programs write it.
 * Visible text stays. Returns how many operations were removed.
 */
export function removeTextLayers(doc: Mupdf.PDFDocument, pageIndex: number): number {
  let pc
  try {
    pc = readPageContent(doc, pageIndex)
  } catch {
    return 0
  }
  const xobjects = doc.findPage(pageIndex).getInheritable('Resources')
  const xdict = xobjects.isDictionary() ? xobjects.get('XObject') : xobjects
  const drop = new Map<number, Uint8Array>()
  const layers: string[] = []
  const stack: number[] = []
  let tr = 0
  pc.ops.forEach((op, i) => {
    switch (op.op) {
      case 'q':
        stack.push(tr)
        break
      case 'Q':
        tr = stack.pop() ?? tr
        break
      case 'Tr': {
        const v = op.operands[0]
        if (typeof v === 'number') tr = v
        break
      }
      case 'Tj':
      case 'TJ':
      case "'":
      case '"':
        if (tr === 3 || tr === 7) drop.set(i, new Uint8Array(0))
        break
      case 'Do': {
        const n = op.operands[0]
        const name = n && typeof n === 'object' && 'kind' in n && n.kind === 'name' ? n.name : null
        if (name !== null && xdict.isDictionary() && isOcrLayer(xdict.get(name).resolve())) {
          drop.set(i, new Uint8Array(0))
          layers.push(name)
        }
        break
      }
    }
  })
  if (drop.size > 0) writePageContent(doc, pageIndex, pc, drop)
  // The removed layers' resource entries too, so the old forms leave the file.
  if (layers.length > 0) {
    const res = ownResources(doc, pageIndex)
    const own = res.get('XObject')
    if (own.isDictionary()) {
      const copy = doc.newDictionary()
      own.forEach((v, k) => {
        if (!layers.includes(String(k))) copy.put(k, v)
      })
      res.put('XObject', copy)
    }
  }
  return drop.size
}

/** How many of a page's XObjects are PaperTidy OCR layers (drawn or not). */
export function ocrLayerCount(doc: Mupdf.PDFDocument, pageIndex: number): number {
  const res = doc.findPage(pageIndex).getInheritable('Resources')
  const x = res.isDictionary() ? res.get('XObject') : res
  let n = 0
  if (x.isDictionary())
    x.forEach((v) => {
      if (isOcrLayer(v.resolve())) n++
    })
  return n
}

/**
 * Writes the recognized pages into `doc`: for each, earlier text layers
 * go first when `force` (S57), then PaperTidy's layer is added. `fontPdf` is
 * one of Tesseract's text-only PDFs (the glyphless font comes from it).
 * Pages with no words get no layer. Returns how many layers were written.
 */
export function writeOcrResults(
  doc: Mupdf.PDFDocument,
  results: readonly OcrPage[],
  fontPdf: Uint8Array,
  force: boolean
): number {
  if (force) for (const r of results) removeTextLayers(doc, r.page)
  const withWords = results.filter((r) => r.words.some((w) => w.text.trim() !== ''))
  if (withWords.length === 0) return 0
  const font = graftOcrFont(doc, fontPdf)
  for (const r of withWords) writeOcrLayer(doc, r.page, r, font)
  return withWords.length
}
