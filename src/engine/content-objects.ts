import type * as Mupdf from 'mupdf'
import type { ContentObjectInfo, TextBoxSpec } from '../shared/engine-types'
import { FIRST_BASELINE, layoutText, LINE_HEIGHT } from '../shared/text-layout'
import {
  concatMatrix,
  IDENTITY,
  invertMatrix,
  transformPoint,
  walkOperations,
  type Matrix
} from './content/gstate'
import {
  addResource,
  imagePlacements,
  readPageContent,
  writePageContent,
  type PageContent
} from './content/page-content'
import { mupdfModule } from './annotations'
import { ContentSyntaxError } from './content/parse'
import { text as bytesOf } from './content/write'
import { fontObject, loadFont, type LoadedFont } from './fonts'

/**
 * Content PaperTidy adds to a page (M8): text boxes now, images, watermarks and
 * other decorations later. Each is a Form XObject marked
 * `/FolioContent << /Kind … /Data (json) >>` and drawn by `q cm /Name Do Q`
 * in the page content, so PaperTidy can find it again (by the marker, through
 * the content tokenizer, D-008) to move, edit or remove it.
 */

const DECORATIONS: ReadonlySet<string> = new Set(['Watermark', 'HeaderFooter', 'Bates', 'Background'])

const num = (v: number): string => String(Math.round(v * 1e4) / 1e4)
const mat = (m: Matrix): string => m.map(num).join(' ')

interface Placed {
  readonly index: number
  readonly name: string
  readonly xobject: Mupdf.PDFObject
  readonly id: number
  readonly kind: string
  readonly data: Record<string, unknown>
  /** The CTM the form is drawn with (form space → user space). */
  readonly ctm: Matrix
  /** The CTM in force before our `cm` (when the q/cm/Do/Q shape PaperTidy writes is intact). */
  readonly parent: Matrix | null
}

/** PaperTidy's content objects on a page, in drawing order. */
function placed(doc: Mupdf.PDFDocument, pageIndex: number, pc: PageContent): Placed[] {
  const resources = doc.findPage(pageIndex).getInheritable('Resources')
  const out: Placed[] = []
  const parents = new Map<number, Matrix>()
  walkOperations(pc.ops, (op, index, st) => {
    if (op.op === 'cm') parents.set(index, st.ctm)
    if (op.op !== 'Do') return
    const n = op.operands[0]
    if (!n || typeof n !== 'object' || !('kind' in n) || n.kind !== 'name') return
    const x = resources.get('XObject', n.name)
    const marker = x.get('FolioContent')
    if (!marker.isDictionary()) return
    let data: Record<string, unknown> = {}
    try {
      data = JSON.parse(marker.get('Data').asString()) as Record<string, unknown>
    } catch {
      // A damaged marker: still listed, so it can be removed.
    }
    const shaped =
      pc.ops[index - 1]?.op === 'cm' && pc.ops[index - 2]?.op === 'q' && pc.ops[index + 1]?.op === 'Q'
    out.push({
      index,
      name: n.name,
      xobject: x,
      id: x.isIndirect() ? x.asIndirect() : -1,
      kind: marker.get('Kind').isName() ? marker.get('Kind').asName() : '',
      data,
      ctm: st.ctm,
      parent: shaped ? (parents.get(index - 1) ?? null) : null
    })
  })
  return out
}

function formSize(x: Mupdf.PDFObject): [number, number] {
  const b = x.get('BBox')
  // PaperTidy's forms keep their box in the data; BBox has padding.
  return [b.get(2).asNumber() - b.get(0).asNumber(), b.get(3).asNumber() - b.get(1).asNumber()]
}

/** The page-space box of a w × h form drawn with `ctm`. */
function pageBox(page: Mupdf.PDFPage, ctm: Matrix, w: number, h: number): [number, number, number, number] {
  const m = concatMatrix(ctm, page.getTransform())
  const pts = [
    transformPoint(m, 0, 0),
    transformPoint(m, w, 0),
    transformPoint(m, 0, h),
    transformPoint(m, w, h)
  ]
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/**
 * The CTM that draws a w × h form (y up) upright in the page's displayed
 * orientation with its top-left at (x, y) in page space.
 */
export function placementMatrix(page: Mupdf.PDFPage, x: number, y: number, h: number): Matrix {
  const toPage: Matrix = [1, 0, 0, -1, x, y + h]
  return concatMatrix(toPage, invertMatrix(page.getTransform()))
}

/**
 * Something on the page Edit Content can show: content PaperTidy added, or an
 * image in the page's own content (moved, resized, deleted or replaced by
 * rewriting just its operation, S40). Images inside forms are shown but
 * can't be edited. Ids: PaperTidy's are the form's object number; a page
 * image's is −(operation index + 1), valid until the page changes.
 */
interface Item {
  readonly id: number
  readonly kind: 'text' | 'image' | 'other'
  readonly source: 'papertidy' | 'page'
  readonly editable: boolean
  /** The CTM it is drawn with; the drawing is w × h in its own space (1 × 1 for images). */
  readonly ctm: Matrix
  readonly w: number
  readonly h: number
  readonly index: number
  readonly papertidy?: Placed
}

function items(doc: Mupdf.PDFDocument, pageIndex: number, pc: PageContent): Item[] {
  const all = placed(doc, pageIndex, pc)
  // Watermarks, headers and footers, Bates numbers and backgrounds have their own dialogs.
  const papertidy = all.filter((p) => !DECORATIONS.has(p.kind))
  const out: Item[] = papertidy.map((p) => {
    const d = p.data
    const [fw, fh] = formSize(p.xobject)
    return {
      id: p.id,
      kind: p.kind === 'Text' ? 'text' : p.kind === 'Image' ? 'image' : 'other',
      source: 'papertidy',
      editable: true,
      ctm: p.ctm,
      w: typeof d['width'] === 'number' ? d['width'] : fw,
      h: typeof d['height'] === 'number' ? d['height'] : fh,
      index: p.index,
      papertidy: p
    }
  })
  const ours = new Set(all.map((p) => p.index))
  let inner = 0
  for (const img of imagePlacements(doc, pageIndex, pc)) {
    // An image inside one of PaperTidy's forms is that object, already listed.
    if (!img.editable && ours.has(img.index)) continue
    out.push({
      id: img.editable ? -(img.index + 1) : -(1_000_000 + inner++),
      kind: 'image',
      source: 'page',
      editable: img.editable,
      ctm: img.ctm,
      w: 1,
      h: 1,
      index: img.index
    })
  }
  return out
}

export function listContentObjects(doc: Mupdf.PDFDocument, pageIndex: number): ContentObjectInfo[] {
  let pc: PageContent
  try {
    pc = readPageContent(doc, pageIndex)
  } catch (err) {
    if (err instanceof ContentSyntaxError) return []
    throw err
  }
  const page = doc.loadPage(pageIndex)
  try {
    return items(doc, pageIndex, pc).map((it) => {
      const spec = it.papertidy?.data['spec']
      const [x0, y0, x1, y1] = pageBox(page, it.ctm, it.w, it.h)
      return {
        id: it.id,
        kind: it.kind,
        source: it.source,
        editable: it.editable,
        rect: [x0, y0, x1, y1],
        width: it.source === 'papertidy' ? it.w : x1 - x0,
        height: it.source === 'papertidy' ? it.h : y1 - y0,
        ...(it.kind === 'text' && spec ? { text: spec as TextBoxSpec } : {})
      }
    })
  } finally {
    page.destroy()
  }
}

/** Appends drawing operations to the page, after its content (whose graphics state is closed off first). */
export function appendToPage(doc: Mupdf.PDFDocument, pageIndex: number, content: string): void {
  const page = doc.findPage(pageIndex)
  const streams: Mupdf.PDFObject[] = []
  const c = page.get('Contents')
  if (c.isArray()) c.forEach((s) => void streams.push(s))
  else if (c.isStream()) streams.push(c)
  // Content that leaves q open or the CTM changed would move what follows: wrap it.
  let open: number
  try {
    let depth = 0
    let ctm: Matrix = IDENTITY
    walkOperations(readPageContent(doc, pageIndex).ops, (op, _i, st) => {
      depth = st.depth + (op.op === 'q' ? 1 : op.op === 'Q' && st.depth > 0 ? -1 : 0)
      ctm = st.ctm
    })
    open = depth === 0 && ctm.every((v, k) => Math.abs(v - (IDENTITY[k] ?? 0)) < 1e-9) ? 0 : depth
  } catch {
    open = 0
  }
  const list = doc.newArray()
  if (open !== 0) list.push(doc.addStream('q\n', {}))
  for (const s of streams) list.push(s)
  if (open !== 0) list.push(doc.addStream(`\n${'Q\n'.repeat(Math.max(1, open + 1))}`, {}))
  list.push(doc.addStream(content, {}))
  page.put('Contents', list)
}

/** The text box's form: its lines laid out with the font's own widths. */
function textForm(
  doc: Mupdf.PDFDocument,
  font: LoadedFont,
  spec: TextBoxSpec,
  width: number
): { form: Mupdf.PDFObject; height: number } {
  const size = spec.size
  const lines = layoutText(spec.text, width, spec.align, (s) => font.width(s, size))
  const height = Math.max(1, lines.length) * LINE_HEIGHT * size
  const [r, g, b] = spec.color
  const ops: string[] = [`q ${num(r)} ${num(g)} ${num(b)} rg BT /F0 ${num(size)} Tf`]
  lines.forEach((line, i) => {
    const y = height - (FIRST_BASELINE + LINE_HEIGHT * i) * size
    ops.push(`1 0 0 1 ${num(line.x)} ${num(y)} Tm`)
    if (line.wordSpace > 0) {
      // Justified: TJ with extra space after each word (in thousandths of the font size).
      const words = line.text.split(' ')
      const gap = num((-line.wordSpace / size) * 1000)
      ops.push(
        `[${words.map((w, k) => (k < words.length - 1 ? `${font.encode(`${w} `)} ${gap}` : font.encode(w))).join(' ')}] TJ`
      )
    } else if (line.text !== '') ops.push(`${font.encode(line.text)} Tj`)
  })
  ops.push('ET Q')
  const fontRef = fontObject(doc, font, spec.text)
  const pad = size
  const form = doc.addStream(ops.join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [-pad, -pad, width + pad, height + pad],
    Resources: { Font: { F0: fontRef } },
    FolioContent: {
      Kind: doc.newName('Text'),
      Data: doc.newString(JSON.stringify({ spec, width, height }))
    }
  })
  return { form, height }
}

/** Characters the font can't show, for the editor to warn about before committing. */
export function missingGlyphs(spec: Pick<TextBoxSpec, 'text' | 'font'>, fontBytes?: Uint8Array): string[] {
  return loadFont(spec.font, fontBytes).missing(spec.text)
}

/** Adds a text box with its top-left at (x, y) in page space, `width` wide. Returns its id. */
export function addTextBox(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  at: { readonly x: number; readonly y: number; readonly width: number },
  spec: TextBoxSpec,
  fontBytes?: Uint8Array
): number {
  const font = loadFont(spec.font, fontBytes)
  const { form, height } = textForm(doc, font, spec, at.width)
  const name = addResource(doc, pageIndex, 'XObject', 'FolioC', form)
  const page = doc.loadPage(pageIndex)
  const ctm = placementMatrix(page, at.x, at.y, height)
  page.destroy()
  appendToPage(doc, pageIndex, `q ${mat(ctm)} cm /${name} Do Q`)
  return form.asIndirect()
}

/**
 * Adds a one-line text box drawn with `ctm` (form space → user space), for
 * text that replaces a line of the page's own (X1): its baseline is
 * FIRST_BASELINE below the box's top. Returns its id.
 */
export function addTextBoxWith(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  spec: TextBoxSpec,
  width: number,
  ctm: Matrix,
  fontBytes?: Uint8Array
): number {
  const font = loadFont(spec.font, fontBytes)
  const { form } = textForm(doc, font, spec, width)
  const name = addResource(doc, pageIndex, 'XObject', 'FolioC', form)
  appendToPage(doc, pageIndex, `q ${mat(ctm)} cm /${name} Do Q`)
  return form.asIndirect()
}

function find(doc: Mupdf.PDFDocument, pageIndex: number, id: number): { pc: PageContent; p: Placed } | null {
  const pc = readPageContent(doc, pageIndex)
  const p = placed(doc, pageIndex, pc).find((x) => x.id === id)
  return p ? { pc, p } : null
}

/** Rewrites a text box: new text, font, size, colour, alignment or width; its top-left stays. */
export function editTextBox(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  spec: TextBoxSpec,
  width: number | undefined,
  fontBytes?: Uint8Array
): number {
  const found = find(doc, pageIndex, id)
  if (!found) return id
  const { pc, p } = found
  const old = p.data as { width?: number; height?: number }
  const page = doc.loadPage(pageIndex)
  const [x0, y0] = pageBox(page, p.ctm, old.width ?? 0, old.height ?? 0)
  const font = loadFont(spec.font, fontBytes)
  const { form, height } = textForm(doc, font, spec, width ?? old.width ?? 200)
  const ctm = placementMatrix(page, x0, y0, height)
  page.destroy()
  // The new form under a new name; the old one goes from the resources.
  const name = addResource(doc, pageIndex, 'XObject', 'FolioC', form)
  const replacement = bytesOf(`q ${mat(ctm)} cm /${name} Do Q`)
  writePageContent(doc, pageIndex, pc, rewriteObject(pc, p, replacement))
  dropResource(doc, pageIndex, p.name)
  return form.asIndirect()
}

/** Changes that replace a placed object's q/cm/Do/Q (or just its Do) with `bytes` (empty to delete). */
function rewriteObject(pc: PageContent, p: Placed, bytes: Uint8Array): Map<number, Uint8Array> {
  const empty = new Uint8Array()
  if (p.parent)
    return new Map([
      [p.index - 2, bytes],
      [p.index - 1, empty],
      [p.index, empty],
      [p.index + 1, empty]
    ])
  return new Map([[p.index, bytes]])
}

function dropResource(doc: Mupdf.PDFDocument, pageIndex: number, name: string): void {
  const own = doc.findPage(pageIndex).get('Resources', 'XObject')
  if (!own.isDictionary() || own.isIndirect()) return
  // Only if nothing else on the page draws it.
  const still = readPageContent(doc, pageIndex).ops.some(
    (op) => op.op === 'Do' && (op.operands[0] as { name?: string } | undefined)?.name === name
  )
  if (!still) own.delete(name)
}

/** The source bytes of an operation (with its operands). */
function opBytes(pc: PageContent, index: number): Uint8Array {
  const op = pc.ops[index]
  return op ? pc.bytes.subarray(op.start, op.end) : new Uint8Array()
}

/** The change that draws an item with CTM `to` instead. */
function redraw(pc: PageContent, it: Item, to: Matrix): [number, Uint8Array] {
  const p = it.papertidy
  if (p?.parent) return [p.index - 1, bytesOf(`${mat(concatMatrix(to, invertMatrix(p.parent)))} cm`)]
  const x = concatMatrix(to, invertMatrix(it.ctm))
  const op = String.fromCharCode(...opBytes(pc, it.index))
  return [it.index, bytesOf(`q ${mat(x)} cm ${op} Q`)]
}

/**
 * Applies a page-space affine map `a` to items (moving: a translation;
 * resizing: old box to new box). Their own orientation is kept.
 */
function transformItems(doc: Mupdf.PDFDocument, pageIndex: number, ids: readonly number[], a: Matrix): void {
  const pc = readPageContent(doc, pageIndex)
  const page = doc.loadPage(pageIndex)
  const m = page.getTransform()
  page.destroy()
  const map = concatMatrix(concatMatrix(m, a), invertMatrix(m))
  const changes = new Map<number, Uint8Array>()
  for (const it of items(doc, pageIndex, pc)) {
    if (!ids.includes(it.id) || !it.editable) continue
    const [k, v] = redraw(pc, it, concatMatrix(it.ctm, map))
    changes.set(k, v)
  }
  writePageContent(doc, pageIndex, pc, changes)
}

/** Moves content (PaperTidy's, or the page's own images) by a page-space offset. */
export function moveContentObjects(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[],
  dx: number,
  dy: number
): void {
  transformItems(doc, pageIndex, ids, [1, 0, 0, 1, dx, dy])
}

/** Fits an item's box to `rect` (page space). */
export function resizeContentObject(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  rect: readonly [number, number, number, number]
): void {
  const pc = readPageContent(doc, pageIndex)
  const it = items(doc, pageIndex, pc).find((x) => x.id === id)
  if (!it) return
  const page = doc.loadPage(pageIndex)
  const [x0, y0, x1, y1] = pageBox(page, it.ctm, it.w, it.h)
  page.destroy()
  const sx = (rect[2] - rect[0]) / (x1 - x0 || 1)
  const sy = (rect[3] - rect[1]) / (y1 - y0 || 1)
  transformItems(doc, pageIndex, [id], [sx, 0, 0, sy, rect[0] - x0 * sx, rect[1] - y0 * sy])
}

export function deleteContentObjects(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[]
): void {
  const pc = readPageContent(doc, pageIndex)
  const gone = items(doc, pageIndex, pc).filter((it) => ids.includes(it.id) && it.editable)
  const changes = new Map<number, Uint8Array>()
  for (const it of gone) {
    if (it.papertidy)
      for (const [k, v] of rewriteObject(pc, it.papertidy, new Uint8Array())) changes.set(k, v)
    else changes.set(it.index, new Uint8Array())
  }
  writePageContent(doc, pageIndex, pc, changes)
  for (const it of gone) if (it.papertidy) dropResource(doc, pageIndex, it.papertidy.name)
}

/** Ids of what Edit Content may change on a page (for checks). */
export function contentObjectIds(doc: Mupdf.PDFDocument, pageIndex: number): number[] {
  try {
    return items(doc, pageIndex, readPageContent(doc, pageIndex))
      .filter((it) => it.editable)
      .map((it) => it.id)
  } catch {
    return []
  }
}

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024
const PNG = [0x89, 0x50, 0x4e, 0x47]
const JPEG = [0xff, 0xd8, 0xff]

/** PNG or JPEG bytes PaperTidy will place; anything else (or too large) is refused. */
export function validImage(bytes: Uint8Array): boolean {
  const starts = (sig: readonly number[]): boolean => sig.every((b, i) => bytes[i] === b)
  return bytes.byteLength > 0 && bytes.byteLength <= MAX_IMAGE_BYTES && (starts(PNG) || starts(JPEG))
}

/** An image's form: w × h points showing the picture (its transparency kept). */
function imageForm(doc: Mupdf.PDFDocument, bytes: Uint8Array, w: number, h: number): Mupdf.PDFObject {
  const img = doc.addImage(new (mupdfModule().Image)(bytes))
  return doc.addStream(`q ${num(w)} 0 0 ${num(h)} 0 0 cm /Im0 Do Q`, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, w, h],
    Resources: { XObject: { Im0: img } },
    FolioContent: { Kind: doc.newName('Image'), Data: doc.newString(JSON.stringify({ width: w, height: h })) }
  })
}

/** Places an image in the page-space box `rect`. Returns its id. */
export function addImage(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  rect: readonly [number, number, number, number],
  bytes: Uint8Array
): number {
  const w = rect[2] - rect[0]
  const h = rect[3] - rect[1]
  const form = imageForm(doc, bytes, w, h)
  const name = addResource(doc, pageIndex, 'XObject', 'FolioC', form)
  const page = doc.loadPage(pageIndex)
  const ctm = placementMatrix(page, rect[0], rect[1], h)
  page.destroy()
  appendToPage(doc, pageIndex, `q ${mat(ctm)} cm /${name} Do Q`)
  return form.asIndirect()
}

/** The image's size in pixels (for keeping proportions). */
export function imageSize(bytes: Uint8Array): [number, number] {
  const img = new (mupdfModule().Image)(bytes)
  return [img.getWidth(), img.getHeight()]
}

/**
 * Replaces an image with another, fitted inside the same box (keeping the
 * new picture's proportions, centred). Returns the new id (a PaperTidy image).
 */
export function replaceImage(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  id: number,
  bytes: Uint8Array
): number {
  const pc = readPageContent(doc, pageIndex)
  const it = items(doc, pageIndex, pc).find((x) => x.id === id)
  if (!it || it.kind !== 'image' || !it.editable) return id
  const page = doc.loadPage(pageIndex)
  const [x0, y0, x1, y1] = pageBox(page, it.ctm, it.w, it.h)
  const [pw, ph] = imageSize(bytes)
  const k = Math.min((x1 - x0) / pw, (y1 - y0) / ph)
  const w = pw * k
  const h = ph * k
  const x = x0 + (x1 - x0 - w) / 2
  const y = y0 + (y1 - y0 - h) / 2
  const ctm = placementMatrix(page, x, y, h)
  page.destroy()
  const form = imageForm(doc, bytes, w, h)
  const name = addResource(doc, pageIndex, 'XObject', 'FolioC', form)
  const drawn = bytesOf(`q ${mat(ctm)} cm /${name} Do Q`)
  // The new form is drawn in the page's default space: undo the CTM in force at the old operation.
  const changes = it.papertidy
    ? rewriteObject(pc, it.papertidy, drawn)
    : new Map([
        [
          it.index,
          bytesOf(`q ${mat(invertMatrix(parentCtm(pc, it.index)))} cm ${String.fromCharCode(...drawn)} Q`)
        ]
      ])
  writePageContent(doc, pageIndex, pc, changes)
  if (it.papertidy) dropResource(doc, pageIndex, it.papertidy.name)
  return form.asIndirect()
}

/** The CTM in force just before operation `index`. */
function parentCtm(pc: PageContent, index: number): Matrix {
  let at: Matrix = IDENTITY
  walkOperations(pc.ops, (_op, i, st) => {
    if (i === index) at = st.ctm
  })
  return at
}
