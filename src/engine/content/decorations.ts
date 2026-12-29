import type * as Mupdf from 'mupdf'
import {
  anchorCentre,
  backgroundMatrix,
  drawMatrix,
  pageTextCharacters,
  pageTexts,
  slotCentre,
  type BackgroundSpec,
  type DecorationKind,
  type PageTextSpec,
  type WatermarkSpec
} from '../../shared/document/decorations'
import { layoutText, LINE_HEIGHT } from '../../shared/text/text-layout'
import { mupdfModule } from '../annotations/annotations'
import { appendToPage } from './content-objects'
import { indicesOf, markedSections } from './filter'
import { concatMatrix, invertMatrix, walkOperations, type Matrix } from './gstate'
import { addResource, readPageContent, writePageContent } from './page-content'
import { fontObject, loadFont, type LoadedFont } from './fonts'

/**
 * Page decorations (M8): a decoration is one marked form shared by the pages
 * it goes on, drawn on each page inside `/Artifact` marked content (so
 * accessibility tools and copy skip it), under or over the page's content.
 * Watermarks also sit in an optional-content group with
 * `/Usage /PageElement /Watermark`, as Acrobat writes them (S38). PaperTidy
 * removes its own decorations by their marker, wherever the drawing has
 * ended up in the page content.
 */

const ARTIFACT_SUBTYPE: Readonly<Record<DecorationKind, string>> = {
  Watermark: '/Type /Pagination /Subtype /Watermark',
  HeaderFooter: '/Type /Pagination',
  Bates: '/Type /Pagination',
  Background: '/Type /Background'
}

const num = (v: number): string => String(Math.round(v * 1e4) / 1e4)
const mat = (m: readonly number[]): string => m.map(num).join(' ')

/** PaperTidy's watermark layer, made once per document. */
function watermarkLayer(doc: Mupdf.PDFDocument): Mupdf.PDFObject {
  const root = doc.getTrailer().get('Root')
  let props = root.get('OCProperties')
  if (!props.isDictionary()) {
    root.put('OCProperties', doc.addObject({ OCGs: [], D: { ON: [], Order: [] } }))
    props = root.get('OCProperties')
  }
  const ocgs = props.get('OCGs')
  for (let k = 0; ocgs.isArray() && k < ocgs.length; k++) {
    const o = ocgs.get(k)
    if (o.get('FolioWatermark').isBoolean()) return o
  }
  const ocg = doc.addObject({
    Type: 'OCG',
    Name: doc.newString('Watermark'),
    FolioWatermark: true,
    Usage: {
      PageElement: { Subtype: doc.newName('Watermark') },
      View: { ViewState: doc.newName('ON') },
      Print: { PrintState: doc.newName('ON') },
      Export: { ExportState: doc.newName('ON') }
    }
  })
  if (!ocgs.isArray()) props.put('OCGs', doc.newArray())
  props.get('OCGs').push(ocg)
  const d = props.get('D')
  if (!d.isDictionary()) props.put('D', doc.addObject({ ON: [], Order: [] }))
  for (const key of ['ON', 'Order']) {
    if (!props.get('D', key).isArray()) props.get('D').put(key, doc.newArray())
    props.get('D', key).push(ocg)
  }
  return ocg
}

/** Takes the layer out of /OCProperties again (when no watermark uses it). */
function dropWatermarkLayer(doc: Mupdf.PDFDocument): void {
  const props = doc.getTrailer().get('Root', 'OCProperties')
  if (!props.isDictionary()) return
  const strip = (arr: Mupdf.PDFObject): void => {
    for (let k = arr.isArray() ? arr.length - 1 : -1; k >= 0; k--)
      if (arr.get(k).get('FolioWatermark').isBoolean()) arr.delete(k)
  }
  strip(props.get('OCGs'))
  strip(props.get('D', 'ON'))
  strip(props.get('D', 'Order'))
  if (props.get('OCGs').isArray() && props.get('OCGs').length === 0)
    doc.getTrailer().get('Root').delete('OCProperties')
}

/** A decoration's form: `content` drawn in a w × h box, at `opacity`, marked as PaperTidy's. */
function decorationForm(
  doc: Mupdf.PDFDocument,
  kind: DecorationKind,
  content: string,
  w: number,
  h: number,
  resources: Record<string, unknown>,
  opacity: number,
  extra: Record<string, unknown> = {}
): Mupdf.PDFObject {
  const gs =
    opacity < 1
      ? { ExtGState: { PaperTidyGs: doc.addObject({ Type: 'ExtGState', ca: opacity, CA: opacity }) } }
      : {}
  return doc.addStream(opacity < 1 ? `/PaperTidyGs gs\n${content}` : content, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, w, h],
    Resources: { ...resources, ...gs },
    FolioContent: { Kind: doc.newName(kind), Data: doc.newString('{}') },
    ...extra
  })
}

/** Text in a form: lines centred, laid out with the font's own widths. Returns the form and its size. */
export function textForm(
  doc: Mupdf.PDFDocument,
  kind: DecorationKind,
  text: string,
  look: { readonly size: number; readonly color: readonly number[] },
  font: LoadedFont,
  fontRef: Mupdf.PDFObject,
  opacity: number,
  extra: Record<string, unknown> = {}
): { form: Mupdf.PDFObject; w: number; h: number } {
  const size = look.size
  const widest = Math.max(1, ...text.split('\n').map((l) => font.width(l, size)))
  const lines = layoutText(text, widest, 'center', (s) => font.width(s, size))
  const h = lines.length * LINE_HEIGHT * size
  const [r = 0, g = 0, b = 0] = look.color
  const ops = [`q ${num(r)} ${num(g)} ${num(b)} rg BT /F0 ${num(size)} Tf`]
  lines.forEach((l, i) => {
    // Baseline 0.25 em above the bottom of each 1.2 em line.
    const y = h - (i + 1) * LINE_HEIGHT * size + 0.25 * size
    ops.push(`1 0 0 1 ${num(l.x)} ${num(y)} Tm ${font.encode(l.text)} Tj`)
  })
  ops.push('ET Q')
  const form = decorationForm(doc, kind, ops.join('\n'), widest, h, { Font: { F0: fontRef } }, opacity, extra)
  return { form, w: widest, h }
}

/** Draws `form` on a page with the page-space matrix `pm`, under or over its content. */
export function drawOnPage(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  kind: DecorationKind,
  form: Mupdf.PDFObject,
  pm: readonly number[],
  behind: boolean
): void {
  const page = doc.loadPage(pageIndex)
  const cm = concatMatrix(pm as unknown as Matrix, invertMatrix(page.getTransform()))
  page.destroy()
  const name = addResource(doc, pageIndex, 'XObject', 'PaperTidyD', form)
  const ops = `q /Artifact <<${ARTIFACT_SUBTYPE[kind]}>> BDC ${mat(cm)} cm /${name} Do EMC Q`
  if (!behind) {
    appendToPage(doc, pageIndex, ops)
    return
  }
  // Under the page's content: a stream of its own before the page's (balanced, so nothing leaks).
  // PaperTidy's backgrounds stay lowest; anything else behind goes just above them.
  const p = doc.findPage(pageIndex)
  const c = p.get('Contents')
  const streams: Mupdf.PDFObject[] = []
  if (c.isArray())
    c.forEach((s) => {
      streams.push(s)
    })
  else if (c.isStream()) streams.push(c)
  let at = 0
  if (kind !== 'Background')
    while (at < streams.length && streams[at]?.get('PaperTidyDecoration').toString() === '/Background') at++
  const mine = doc.addStream(`${ops}\n`, { PaperTidyDecoration: doc.newName(kind) })
  const list = doc.newArray()
  streams.forEach((st, k) => {
    if (k === at) list.push(mine)
    list.push(st)
  })
  if (at >= streams.length) list.push(mine)
  p.put('Contents', list)
}

/** The page's displayed size (rotation and crop applied), in points. */
export function displayedSize(doc: Mupdf.PDFDocument, pageIndex: number): { width: number; height: number } {
  const page = doc.loadPage(pageIndex)
  const [x0, y0, x1, y1] = page.getBounds()
  page.destroy()
  return { width: x1 - x0, height: y1 - y0 }
}

/**
 * Removes PaperTidy's decorations of `kind` from every page (or `pages`):
 * their marked sections, or their drawing alone if it was moved out of one.
 * Returns how many pages changed. Pages whose content can't be read are skipped.
 */
export function removeDecorations(
  doc: Mupdf.PDFDocument,
  kind: DecorationKind,
  pages?: readonly number[]
): number {
  let changed = 0
  for (const p of pages ?? Array.from({ length: doc.countPages() }, (_, k) => k)) {
    let pc
    try {
      pc = readPageContent(doc, p)
    } catch {
      continue
    }
    const res = doc.findPage(p).getInheritable('Resources')
    const ours = new Set<string>()
    const doAt = new Map<number, string>()
    walkOperations(pc.ops, (op, index) => {
      if (op.op !== 'Do') return
      const n = op.operands[0]
      if (!n || typeof n !== 'object' || !('kind' in n) || n.kind !== 'name') return
      const marker = res.get('XObject', n.name, 'FolioContent')
      if (marker.isDictionary() && marker.get('Kind').isName() && marker.get('Kind').asName() === kind) {
        ours.add(n.name)
        doAt.set(index, n.name)
      }
    })
    if (doAt.size === 0) continue
    // A marked section holding one of our drawings goes whole; a stray drawing goes alone.
    const sections = markedSections(pc.ops).filter(
      (s) => s.tag === 'Artifact' && [...doAt.keys()].some((k) => k > s.begin && k < s.end)
    )
    const drop = indicesOf(sections)
    for (const k of doAt.keys()) drop.add(k)
    writePageContent(doc, p, pc, new Map([...drop].map((k) => [k, new Uint8Array()])))
    const xo = doc.findPage(p).get('Resources', 'XObject')
    if (xo.isDictionary() && !xo.isIndirect()) for (const name of ours) xo.delete(name)
    changed++
  }
  if (kind === 'Watermark') dropWatermarkLayer(doc)
  return changed
}

/** Adds a watermark to the chosen pages. Returns how many pages got it. */
export function addWatermark(
  doc: Mupdf.PDFDocument,
  spec: WatermarkSpec,
  fontBytes: Uint8Array | undefined,
  image: Uint8Array | undefined
): number {
  if (spec.replace) removeDecorations(doc, 'Watermark')
  const layer = watermarkLayer(doc)
  const c = spec.content
  let form: Mupdf.PDFObject
  let w: number
  let h: number
  if (c.kind === 'text') {
    const font = loadFont(c.font, fontBytes)
    ;({ form, w, h } = textForm(
      doc,
      'Watermark',
      c.text,
      c,
      font,
      fontObject(doc, font, c.text),
      spec.opacity,
      {
        OC: layer
      }
    ))
  } else {
    if (!image) throw new Error('No image for the watermark')
    const img = new (mupdfModule().Image)(image)
    w = 100
    h = (100 * img.getHeight()) / Math.max(1, img.getWidth())
    const ref = doc.addImage(img)
    form = decorationForm(
      doc,
      'Watermark',
      `q ${num(w)} 0 0 ${num(h)} 0 0 cm /Im0 Do Q`,
      w,
      h,
      { XObject: { Im0: ref } },
      spec.opacity,
      { OC: layer }
    )
  }
  const pages = spec.pages ?? Array.from({ length: doc.countPages() }, (_, k) => k)
  for (const p of pages) {
    const size = displayedSize(doc, p)
    const scale = c.kind === 'image' ? (c.scale * size.width) / w : 1
    const [cx, cy] = anchorCentre(size, w, h, scale, spec.rotation, spec.anchor, spec.offset)
    drawOnPage(doc, p, 'Watermark', form, drawMatrix(cx, cy, w, h, scale, spec.rotation), spec.behind)
  }
  return pages.length
}

/**
 * Headers and footers, page numbers (kind HeaderFooter) or Bates numbers
 * (kind Bates): text in up to six slots on each chosen page, over the
 * content, inside the margins. One font (subset to every character used)
 * serves all the pages. Returns how many pages got text.
 */
export function addPageText(
  doc: Mupdf.PDFDocument,
  kind: 'HeaderFooter' | 'Bates',
  spec: PageTextSpec,
  fontBytes: Uint8Array | undefined
): number {
  if (spec.replace) removeDecorations(doc, kind)
  const texts = pageTexts(spec, doc.countPages())
  const font = loadFont(spec.look.font, fontBytes)
  const fontRef = fontObject(doc, font, pageTextCharacters(spec, doc.countPages()))
  let count = 0
  for (const [p, slots] of texts) {
    if (slots.size === 0) continue
    const size = displayedSize(doc, p)
    for (const [slot, text] of slots) {
      const { form, w, h } = textForm(doc, kind, text, spec.look, font, fontRef, 1)
      const [cx, cy] = slotCentre(size, slot, w, h, spec.margins)
      drawOnPage(doc, p, kind, form, drawMatrix(cx, cy, w, h, 1, 0), false)
    }
    count++
  }
  return count
}

/** A colour or picture under each chosen page's content. Returns how many pages got it. */
export function addBackground(
  doc: Mupdf.PDFDocument,
  spec: BackgroundSpec,
  image: Uint8Array | undefined
): number {
  if (spec.replace) removeDecorations(doc, 'Background')
  const c = spec.content
  let form: Mupdf.PDFObject
  let aspect = 1
  if (c.kind === 'color') {
    const [r, g, b] = c.color
    form = decorationForm(
      doc,
      'Background',
      `${num(r)} ${num(g)} ${num(b)} rg 0 0 1 1 re f`,
      1,
      1,
      {},
      spec.opacity
    )
  } else {
    if (!image) throw new Error('No image for the background')
    const img = new (mupdfModule().Image)(image)
    aspect = img.getWidth() / Math.max(1, img.getHeight())
    form = decorationForm(
      doc,
      'Background',
      '1 0 0 1 0 0 cm /Im0 Do',
      1,
      1,
      { XObject: { Im0: doc.addImage(img) } },
      spec.opacity
    )
  }
  const pages = spec.pages ?? Array.from({ length: doc.countPages() }, (_, k) => k)
  for (const p of pages)
    drawOnPage(
      doc,
      p,
      'Background',
      form,
      backgroundMatrix(displayedSize(doc, p), c.kind === 'image' ? c.mode : 'stretch', aspect),
      true
    )
  return pages.length
}
