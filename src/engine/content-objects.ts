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
import { addResource, readPageContent, writePageContent, type PageContent } from './content/page-content'
import { ContentSyntaxError } from './content/parse'
import { text as bytesOf } from './content/write'
import { fontObject, loadFont, type LoadedFont } from './fonts'

/**
 * Content Folio adds to a page (M8): text boxes now, images, watermarks and
 * other decorations later. Each is a Form XObject marked
 * `/FolioContent << /Kind … /Data (json) >>` and drawn by `q cm /Name Do Q`
 * in the page content, so Folio can find it again (by the marker, through
 * the content tokenizer, D-008) to move, edit or remove it.
 */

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
  /** The CTM in force before our `cm` (when the q/cm/Do/Q shape Folio writes is intact). */
  readonly parent: Matrix | null
}

/** Folio's content objects on a page, in drawing order. */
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
  // Folio's forms keep their box in the data; BBox has padding.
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
    return placed(doc, pageIndex, pc).map((p) => {
      const d = p.data
      const w = typeof d['width'] === 'number' ? d['width'] : formSize(p.xobject)[0]
      const h = typeof d['height'] === 'number' ? d['height'] : formSize(p.xobject)[1]
      const info: ContentObjectInfo = {
        id: p.id,
        kind: p.kind === 'Text' ? 'text' : p.kind === 'Image' ? 'image' : 'other',
        rect: pageBox(page, p.ctm, w, h),
        ...(p.kind === 'Text' && d['spec'] ? { text: d['spec'] as TextBoxSpec } : {}),
        width: w,
        height: h
      }
      return info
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

/** Moves content objects by a page-space offset. */
export function moveContentObjects(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[],
  dx: number,
  dy: number
): void {
  const pc = readPageContent(doc, pageIndex)
  const page = doc.loadPage(pageIndex)
  const m = page.getTransform()
  page.destroy()
  const shift = concatMatrix(concatMatrix(m, [1, 0, 0, 1, dx, dy]), invertMatrix(m))
  const changes = new Map<number, Uint8Array>()
  for (const p of placed(doc, pageIndex, pc)) {
    if (!ids.includes(p.id)) continue
    const to = concatMatrix(p.ctm, shift)
    if (p.parent) changes.set(p.index - 1, bytesOf(`${mat(concatMatrix(to, invertMatrix(p.parent)))} cm`))
    else changes.set(p.index, bytesOf(`q ${mat(concatMatrix(to, invertMatrix(p.ctm)))} cm /${p.name} Do Q`))
  }
  writePageContent(doc, pageIndex, pc, changes)
}

export function deleteContentObjects(
  doc: Mupdf.PDFDocument,
  pageIndex: number,
  ids: readonly number[]
): void {
  const pc = readPageContent(doc, pageIndex)
  const gone = placed(doc, pageIndex, pc).filter((p) => ids.includes(p.id))
  const changes = new Map<number, Uint8Array>()
  for (const p of gone) for (const [k, v] of rewriteObject(pc, p, new Uint8Array())) changes.set(k, v)
  writePageContent(doc, pageIndex, pc, changes)
  for (const p of gone) dropResource(doc, pageIndex, p.name)
}

/** Ids of Folio content objects on a page (for checks). */
export function contentObjectIds(doc: Mupdf.PDFDocument, pageIndex: number): number[] {
  try {
    return placed(doc, pageIndex, readPageContent(doc, pageIndex)).map((p) => p.id)
  } catch {
    return []
  }
}
