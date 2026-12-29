import type * as Mupdf from 'mupdf'
import type { SanitizeOptions } from '../../shared/redaction/redaction'
import { mupdfModule } from '../annotations/annotations'
import { embeddedFiles } from '../structure/attachments'
import { indicesOf, markedSections } from '../content/filter'
import { readPageContent, writePageContent } from '../content/page-content'
import { parseContent, type Operand, type Operation } from '../content/parse'
import { spliceOperations } from '../content/write'
import { countMarks, intersects, keepingLinks, type Box } from './redact'

/**
 * Sanitize (M10): removes what a reader of the page doesn't see but the
 * file still holds. Each part is optional. The caller saves the result as
 * a full rewrite with garbage collection, which also drops old revisions
 * and every object nothing refers to any more.
 */

const nameOf = (o: Mupdf.PDFObject): string | null => (o.isName() ? o.asName() : null)
const deref = (o: Mupdf.PDFObject): Mupdf.PDFObject => (o.isNull() ? o : o.resolve())

/** Every object in the file that is a dictionary (or a stream), resolved. */
function eachDict(doc: Mupdf.PDFDocument, fn: (o: Mupdf.PDFObject, num: number) => void): void {
  const total = doc.countObjects()
  for (let n = 1; n < total; n++) {
    const o = doc.newIndirect(n).resolve()
    if (o.isDictionary()) fn(o, n)
  }
}

/** Removes array members by object number. */
function dropFrom(arr: Mupdf.PDFObject, nums: ReadonlySet<number>): number {
  let k = 0
  if (!arr.isArray()) return 0
  for (let i = arr.length - 1; i >= 0; i--) {
    const x = arr.get(i)
    if (x.isIndirect() && nums.has(x.asIndirect())) {
      arr.delete(i)
      k++
    }
  }
  return k
}

/** Annotations of every page that `pick` chooses are removed (with their pop-ups). Returns how many. */
function removeAnnotations(
  doc: Mupdf.PDFDocument,
  pick: (a: Mupdf.PDFObject, type: string) => boolean
): number {
  let removed = 0
  for (let i = 0; i < doc.countPages(); i++) {
    const annots = doc.findPage(i).get('Annots')
    if (!annots.isArray()) continue
    const gone = new Set<number>()
    annots.forEach((a) => {
      const type = nameOf(a.get('Subtype')) ?? ''
      if (!a.isIndirect() || !pick(a, type)) return
      gone.add(a.asIndirect())
      if (type !== 'Popup') removed++
      const popup = a.get('Popup')
      if (popup.isIndirect()) gone.add(popup.asIndirect())
    })
    // Pop-ups whose parent goes.
    annots.forEach((a) => {
      const parent = a.get('Parent')
      if (
        a.isIndirect() &&
        nameOf(a.get('Subtype')) === 'Popup' &&
        parent.isIndirect() &&
        gone.has(parent.asIndirect())
      )
        gone.add(a.asIndirect())
    })
    dropFrom(annots, gone)
  }
  return removed
}

// --- comments ---------------------------------------------------------------

/** Comments and markup: every annotation except links, form fields and redaction marks. */
export function removeComments(doc: Mupdf.PDFDocument): number {
  return removeAnnotations(doc, (_a, type) => !['Link', 'Widget', 'Redact', 'Popup'].includes(type))
}

// --- attachments ------------------------------------------------------------

export function removeAttachments(doc: Mupdf.PDFDocument): number {
  const files = Object.keys(embeddedFiles(doc)).length
  const root = doc.getTrailer().get('Root')
  const names = root.get('Names')
  if (names.isDictionary()) names.delete('EmbeddedFiles')
  root.delete('Collection')
  // Associated files (PDF 2.0) wherever they are.
  eachDict(doc, (o) => {
    if (!o.get('AF').isNull()) o.delete('AF')
  })
  return files + removeAnnotations(doc, (_a, type) => type === 'FileAttachment')
}

// --- scripts and actions ----------------------------------------------------

/** Actions that run code, send or fetch data, or open other files and media. Links to pages and web addresses stay. */
const UNSAFE_ACTIONS = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'ImportData',
  'GoToR',
  'GoToE',
  'Rendition',
  'Movie',
  'Sound',
  'RichMediaExecute'
])

/** An action is unsafe if it, or one it chains to (/Next), is. */
function unsafeAction(a: Mupdf.PDFObject, depth = 0): boolean {
  if (depth > 16) return true
  const act = deref(a)
  if (!act.isDictionary()) return false
  if (UNSAFE_ACTIONS.has(nameOf(act.get('S')) ?? '')) return true
  const next = act.get('Next')
  if (next.isArray()) {
    let bad = false
    next.forEach((x) => {
      if (unsafeAction(x, depth + 1)) bad = true
    })
    return bad
  }
  return !next.isNull() && unsafeAction(next, depth + 1)
}

export function removeScripts(doc: Mupdf.PDFDocument): number {
  let n = 0
  const root = doc.getTrailer().get('Root')
  const names = root.get('Names')
  if (names.isDictionary() && !names.get('JavaScript').isNull()) {
    names.delete('JavaScript')
    n++
  }
  const open = root.get('OpenAction')
  if (open.isDictionary() && unsafeAction(open)) {
    root.delete('OpenAction')
    n++
  }
  const form = root.get('AcroForm')
  if (form.isDictionary()) {
    // XFA carries its own scripts; /CO is the calculation order.
    for (const k of ['XFA', 'CO'])
      if (!form.get(k).isNull()) {
        form.delete(k)
        n++
      }
  }
  // Links whose action is unsafe go; other objects lose the action.
  const links = new Set<number>()
  eachDict(doc, (o, num) => {
    if (!o.get('AA').isNull()) {
      o.delete('AA')
      n++
    }
    const a = o.get('A')
    if (!a.isNull() && unsafeAction(a)) {
      if (nameOf(o.get('Subtype')) === 'Link') links.add(num)
      else o.delete('A')
      n++
    }
  })
  if (links.size > 0) removeAnnotations(doc, (a) => a.isIndirect() && links.has(a.asIndirect()))
  return n
}

// --- metadata ---------------------------------------------------------------

export function removeMetadata(doc: Mupdf.PDFDocument): number {
  let n = 0
  const trailer = doc.getTrailer()
  // An /Info in the catalog too: MuPDF's new documents have one there (D-003).
  for (const holder of [trailer, trailer.get('Root')])
    if (holder.isDictionary() && !holder.get('Info').isNull()) {
      holder.delete('Info')
      n++
    }
  eachDict(doc, (o) => {
    for (const k of ['Metadata', 'PieceInfo'])
      if (!o.get(k).isNull()) {
        o.delete(k)
        n++
      }
  })
  return n
}

// --- hidden layers ----------------------------------------------------------

/** The layers (OCG object numbers) that are off in the default configuration. */
function hiddenLayers(doc: Mupdf.PDFDocument): Set<number> {
  const props = doc.getTrailer().get('Root', 'OCProperties')
  const out = new Set<number>()
  if (!props.isDictionary()) return out
  const all: number[] = []
  const ocgs = props.get('OCGs')
  if (ocgs.isArray())
    ocgs.forEach((g) => {
      if (g.isIndirect()) all.push(g.asIndirect())
    })
  const d = props.get('D')
  const list = (key: string): Set<number> => {
    const s = new Set<number>()
    const arr = d.isDictionary() ? d.get(key) : d
    if (arr.isArray())
      arr.forEach((g) => {
        if (g.isIndirect()) s.add(g.asIndirect())
      })
    return s
  }
  const baseOff = d.isDictionary() && nameOf(d.get('BaseState')) === 'OFF'
  const on = list('ON')
  const off = list('OFF')
  for (const g of all) if (baseOff ? !on.has(g) : off.has(g)) out.add(g)
  return out
}

/** Whether an /OC entry (a layer, or a membership dictionary of layers) is hidden. */
function ocHidden(oc: Mupdf.PDFObject, hidden: ReadonlySet<number>): boolean {
  if (oc.isNull()) return false
  const o = deref(oc)
  if (!o.isDictionary()) return false
  if (nameOf(o.get('Type')) !== 'OCMD') return oc.isIndirect() && hidden.has(oc.asIndirect())
  // Visibility expressions (/VE) are kept: PaperTidy doesn't evaluate them.
  if (!o.get('VE').isNull()) return false
  const members: boolean[] = []
  const g = o.get('OCGs')
  if (g.isArray())
    g.forEach((x) => {
      members.push(x.isIndirect() && hidden.has(x.asIndirect()))
    })
  else if (g.isIndirect()) members.push(hidden.has(g.asIndirect()))
  if (members.length === 0) return false
  const anyOn = members.some((h) => !h)
  const allOn = members.every((h) => !h)
  switch (nameOf(o.get('P')) ?? 'AnyOn') {
    case 'AllOn':
      return !allOn
    case 'AnyOff':
      return allOn
    case 'AllOff':
      return anyOn
    default:
      return !anyOn
  }
}

const opName = (o: Operand | undefined): string | null =>
  o && typeof o === 'object' && 'kind' in o && o.kind === 'name' ? o.name : null

/** The operations in a content stream that draw hidden layers: /OC sections and Do of hidden XObjects. */
function hiddenOps(
  ops: readonly Operation[],
  resources: Mupdf.PDFObject,
  hidden: ReadonlySet<number>
): Set<number> {
  const props = resources.isDictionary() ? resources.get('Properties') : resources
  const xobjects = resources.isDictionary() ? resources.get('XObject') : resources
  const sections = markedSections(ops).filter((s) => {
    if (s.tag !== 'OC') return false
    const name = opName(s.properties ?? undefined)
    return name !== null && props.isDictionary() && ocHidden(props.get(name), hidden)
  })
  const out = indicesOf(sections)
  ops.forEach((op, i) => {
    if (op.op !== 'Do') return
    const name = opName(op.operands[0])
    if (name === null || !xobjects.isDictionary()) return
    const x = deref(xobjects.get(name))
    if (x.isDictionary() && ocHidden(x.get('OC'), hidden)) out.add(i)
  })
  return out
}

export function removeHiddenLayers(doc: Mupdf.PDFDocument): number {
  const hidden = hiddenLayers(doc)
  const root = doc.getTrailer().get('Root')
  if (hidden.size === 0) return 0
  const empty = new Uint8Array(0)
  let n = 0
  // Page content.
  for (let i = 0; i < doc.countPages(); i++) {
    let pc
    try {
      pc = readPageContent(doc, i)
    } catch {
      continue
    }
    const drop = hiddenOps(pc.ops, doc.findPage(i).getInheritable('Resources'), hidden)
    if (drop.size === 0) continue
    writePageContent(doc, i, pc, new Map([...drop].map((k) => [k, empty])))
    n += drop.size
  }
  // Form XObjects (each with its own resources).
  eachDict(doc, (o) => {
    if (!o.isStream() || nameOf(o.get('Subtype')) !== 'Form') return
    let src: Uint8Array
    let ops: Operation[]
    try {
      src = o.readStream().asUint8Array().slice()
      ops = parseContent(src)
    } catch {
      return
    }
    const drop = hiddenOps(ops, o.get('Resources'), hidden)
    if (drop.size === 0) return
    o.writeStream(spliceOperations(src, ops, new Map([...drop].map((k) => [k, empty]))))
    n += drop.size
  })
  // Annotations in hidden layers.
  n += removeAnnotations(doc, (a) => ocHidden(a.get('OC'), hidden))
  // Resource entries that name hidden layers or hidden XObjects (nothing draws them now).
  const pruneResources = (res: Mupdf.PDFObject): void => {
    if (!res.isDictionary()) return
    for (const [category, test] of [
      ['Properties', (v: Mupdf.PDFObject) => ocHidden(v, hidden)],
      ['XObject', (v: Mupdf.PDFObject) => deref(v).isDictionary() && ocHidden(deref(v).get('OC'), hidden)]
    ] as const) {
      const dict = res.get(category)
      if (!dict.isDictionary()) continue
      const keys: string[] = []
      dict.forEach((v, k) => {
        if (test(v)) keys.push(String(k))
      })
      for (const k of keys) dict.delete(k)
    }
  }
  eachDict(doc, (o) => {
    pruneResources(o)
    const res = o.get('Resources')
    if (res.isDictionary() && !res.isIndirect()) pruneResources(res)
  })
  // The layers themselves.
  const props = root.get('OCProperties')
  if (props.isDictionary()) {
    dropFrom(props.get('OCGs'), hidden)
    const configs: Mupdf.PDFObject[] = [props.get('D')]
    const more = props.get('Configs')
    if (more.isArray()) more.forEach((c) => void configs.push(c))
    const prune = (arr: Mupdf.PDFObject, depth: number): void => {
      if (!arr.isArray() || depth > 16) return
      dropFrom(arr, hidden)
      arr.forEach((x) => {
        if (x.isArray()) prune(x, depth + 1)
      })
    }
    for (const c of configs) {
      if (!c.isDictionary()) continue
      for (const k of ['ON', 'OFF', 'Order', 'RBGroups', 'Locked']) prune(c.get(k), 0)
      const as = c.get('AS')
      if (as.isArray())
        as.forEach((u) => {
          if (u.isDictionary()) prune(u.get('OCGs'), 0)
        })
    }
    const left = props.get('OCGs')
    if (!left.isArray() || left.length === 0) root.delete('OCProperties')
  }
  return n
}

// --- hidden text ------------------------------------------------------------

/** Most pixels a comparison render may have (WASM heap): large pages render smaller. */
const MAX_PIXELS = 6_000_000

/** Removes BT … ET from a content stream. */
function stripText(src: Uint8Array): Uint8Array | null {
  let ops: Operation[]
  try {
    ops = parseContent(src)
  } catch {
    return null
  }
  const drop = new Map<number, Uint8Array>()
  let inText = false
  ops.forEach((op, i) => {
    if (op.op === 'BT') inText = true
    if (inText) drop.set(i, new Uint8Array(0))
    if (op.op === 'ET') inText = false
  })
  return drop.size === 0 ? null : spliceOperations(src, ops, drop)
}

/** A copy of the document with no text at all (pages and forms), to render the pages without it. */
function withoutText(doc: Mupdf.PDFDocument): Mupdf.PDFDocument {
  const M = mupdfModule()
  const copy = M.Document.openDocument(doc.saveToBuffer('').asUint8Array().slice(), 'application/pdf').asPDF()
  if (!copy) throw new Error('copy failed')
  for (let i = 0; i < copy.countPages(); i++) {
    let pc
    try {
      pc = readPageContent(copy, i)
    } catch {
      continue
    }
    const changes = new Map<number, Uint8Array>()
    let inText = false
    pc.ops.forEach((op, k) => {
      if (op.op === 'BT') inText = true
      if (inText) changes.set(k, new Uint8Array(0))
      if (op.op === 'ET') inText = false
    })
    if (changes.size > 0) writePageContent(copy, i, pc, changes)
  }
  eachDict(copy, (o) => {
    if (!o.isStream() || nameOf(o.get('Subtype')) !== 'Form') return
    const out = stripText(o.readStream().asUint8Array().slice())
    if (out) o.writeStream(out)
  })
  return copy
}

interface Raster {
  px: Uint8Array
  w: number
  h: number
  x0: number
  y0: number
  scale: number
}

function render(page: Mupdf.Page, scale: number): Raster {
  const M = mupdfModule()
  const m = M.Matrix.scale(scale, scale)
  const bbox = M.Rect.transform(page.getBounds(), m)
  const pm = new M.Pixmap(M.ColorSpace.DeviceRGB, bbox, false)
  try {
    pm.clear(255)
    const dev = new M.DrawDevice(M.Matrix.identity, pm)
    page.runPageContents(dev, m)
    dev.close()
    return {
      px: new Uint8Array(pm.getPixels()),
      w: pm.getWidth(),
      h: pm.getHeight(),
      x0: pm.getX(),
      y0: pm.getY(),
      scale
    }
  } finally {
    pm.destroy()
  }
}

/** The biggest channel difference between two renders inside a box (page space), its edges trimmed. */
function maxDiff(a: Raster, b: Raster, box: Box): number {
  const inset = 0.2
  const w = box[2] - box[0]
  const h = box[3] - box[1]
  const x0 = Math.floor((box[0] + w * inset) * a.scale - a.x0)
  const x1 = Math.ceil((box[2] - w * inset) * a.scale - a.x0)
  const y0 = Math.floor((box[1] + h * inset) * a.scale - a.y0)
  const y1 = Math.ceil((box[3] - h * inset) * a.scale - a.y0)
  let max = 0
  for (let y = Math.max(0, y0); y < Math.min(a.h, Math.max(y1, y0 + 1)); y++)
    for (let x = Math.max(0, x0); x < Math.min(a.w, Math.max(x1, x0 + 1)); x++) {
      const i = (y * a.w + x) * 3
      for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs((a.px[i + c] ?? 0) - (b.px[i + c] ?? 0)))
    }
  return max
}

/** Below this, a character drew nothing a reader can see (anti-aliasing noise). */
const VISIBLE_DIFF = 40

const bboxOf = (q: readonly number[]): Box => {
  const xs = [q[0] ?? 0, q[2] ?? 0, q[4] ?? 0, q[6] ?? 0]
  const ys = [q[1] ?? 0, q[3] ?? 0, q[5] ?? 0, q[7] ?? 0]
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

const area = (b: Box): number => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
const overlap = (a: Box, b: Box): number =>
  area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])])

/** A page's hidden characters: off the page, or drawing nothing visible (S48). */
export function hiddenCharacters(
  page: Mupdf.PDFPage,
  plain: Mupdf.Page
): { hidden: { c: string; box: Box }[]; kept: number } {
  const bounds: Box = page.getBounds()
  const pagePx = area(bounds)
  const scale = Math.max(0.5, Math.min(2, Math.sqrt(MAX_PIXELS / Math.max(1, pagePx))))
  const chars: { c: string; box: Box }[] = []
  page.toStructuredText('clip=no').walk({
    onChar(c, _o, _f, _s, quad) {
      if (c.trim() !== '') chars.push({ c, box: bboxOf(quad) })
    }
  })
  if (chars.length === 0) return { hidden: [], kept: 0 }
  const withText = render(page, scale)
  const without = render(plain, scale)
  const visible: Box[] = []
  const candidates: { c: string; box: Box }[] = []
  for (const ch of chars) {
    if (!intersects(ch.box, bounds)) candidates.push(ch)
    else if (maxDiff(withText, without, ch.box) < VISIBLE_DIFF) candidates.push(ch)
    else visible.push(ch.box)
  }
  // A hidden character under visible text can't go without taking that text with it.
  const hidden: { c: string; box: Box }[] = []
  let kept = 0
  for (const ch of candidates) {
    if (visible.some((v) => overlap(v, ch.box) > area(ch.box) * 0.3)) kept++
    else hidden.push(ch)
  }
  return { hidden, kept }
}

/**
 * Removes hidden text from every page: text-only redaction over each hidden
 * character (images and vector art untouched). Pages with redaction marks
 * must have them applied first (redaction applies every mark on a page).
 */
export function removeHiddenText(
  doc: Mupdf.PDFDocument,
  onPage?: (done: number, total: number) => void
): { removed: number; kept: number } {
  const M = mupdfModule()
  const plain = withoutText(doc)
  let removed = 0
  let kept = 0
  try {
    const total = doc.countPages()
    for (let i = 0; i < total; i++) {
      const page = doc.loadPage(i)
      const plainPage = plain.loadPage(i)
      const found = hiddenCharacters(page, plainPage)
      kept += found.kept
      if (found.hidden.length > 0) {
        for (const ch of found.hidden) {
          // The centre of the glyph only, so neighbours aren't caught.
          const w = ch.box[2] - ch.box[0]
          const h = ch.box[3] - ch.box[1]
          const r = page.createAnnotation('Redact')
          r.setRect([ch.box[0] + w * 0.3, ch.box[1] + h * 0.3, ch.box[2] - w * 0.3, ch.box[3] - h * 0.3])
        }
        // Hidden text goes; a link over it stays (MuPDF would delete it too).
        keepingLinks(doc, i, () => {
          page.applyRedactions(
            false,
            M.PDFPage.REDACT_IMAGE_NONE,
            M.PDFPage.REDACT_LINE_ART_NONE,
            M.PDFPage.REDACT_TEXT_REMOVE
          )
        })
        removed += found.hidden.length
      }
      onPage?.(i + 1, total)
    }
  } finally {
    plain.destroy()
  }
  return { removed, kept }
}

/** What each part removed. */
export type SanitizeCounts = Record<keyof SanitizeOptions, number> & { hiddenKept: number }

export function sanitize(
  doc: Mupdf.PDFDocument,
  opts: SanitizeOptions,
  onPage?: (done: number, total: number) => void
): SanitizeCounts {
  const counts: SanitizeCounts = {
    metadata: 0,
    hiddenText: 0,
    attachments: 0,
    scripts: 0,
    comments: 0,
    hiddenLayers: 0,
    hiddenKept: 0
  }
  if (opts.comments) counts.comments = removeComments(doc)
  if (opts.attachments) counts.attachments = removeAttachments(doc)
  if (opts.scripts) counts.scripts = removeScripts(doc)
  if (opts.metadata) counts.metadata = removeMetadata(doc)
  if (opts.hiddenLayers) counts.hiddenLayers = removeHiddenLayers(doc)
  if (opts.hiddenText) {
    // Redaction applies every mark on a page: marks must be applied (or removed) first.
    if (countMarks(doc) > 0) throw new Error('MARKS_PRESENT')
    const r = removeHiddenText(doc, onPage)
    counts.hiddenText = r.removed
    counts.hiddenKept = r.kept
  }
  return counts
}
