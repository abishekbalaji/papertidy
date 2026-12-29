import type * as Mupdf from 'mupdf'
import type { FieldInfo, FieldKind, FieldRef, FormInfo } from '@shared/engine-types'
import { buttonAction } from './fill'

/**
 * Form fields (M6). A field is what the user fills; each of its widgets is
 * one place on a page (a radio group has one per button). Ids are widget
 * object numbers, stable like annotation ids (S16).
 */

const KINDS: Readonly<Record<string, FieldKind>> = {
  text: 'text',
  checkbox: 'checkbox',
  radiobutton: 'radio',
  combobox: 'combo',
  listbox: 'list',
  signature: 'signature',
  button: 'button'
}

/** Annotation flags: hidden (2) and no-view (32) widgets aren't shown or filled. */
const HIDDEN = 2 | 32

/** Field flags (ISO 32000 12.7.4). */
export const FF = {
  readOnly: 1,
  required: 1 << 1,
  multiline: 1 << 12,
  password: 1 << 13,
  noToggleToOff: 1 << 14,
  radio: 1 << 15,
  combo: 1 << 17,
  edit: 1 << 18,
  multiSelect: 1 << 21,
  comb: 1 << 24
} as const

/** True when the page's /Annots has at least one widget (without loading the page). */
export function pageHasWidgets(doc: Mupdf.PDFDocument, page: number): boolean {
  const annots = doc.findPage(page).get('Annots')
  if (!annots.isArray()) return false
  for (let i = 0; i < annots.length; i++) if (annots.get(i).get('Subtype').asName() === 'Widget') return true
  return false
}

/** /DA's font size ("/Helv 12 Tf"); 0 means "fit". */
function fontSize(da: string): number {
  const m = /(\d+(?:\.\d+)?)\s+Tf/.exec(da)
  return m ? Number(m[1]) : 0
}

/** A field's value as the list of strings it holds (/V may be a name, a string or an array). */
export function rawValues(obj: Mupdf.PDFObject): string[] {
  const v = obj.getInheritable('V')
  const one = (x: Mupdf.PDFObject): string => (x.isName() ? x.asName() : x.isString() ? x.asString() : '')
  if (v.isArray()) {
    const out: string[] = []
    v.forEach((x) => out.push(one(x)))
    return out
  }
  return v.isNull() ? [] : [one(v)]
}

/** The names of a check box or radio button's "on" appearances (all but /Off). */
function onStates(obj: Mupdf.PDFObject): string[] {
  const n = obj.get('AP', 'N')
  const out: string[] = []
  if (n.isDictionary() && !n.isStream())
    n.forEach((_, k) => {
      if (String(k) !== 'Off') out.push(String(k))
    })
  return out
}

/** Everything the viewer needs about one widget. */
export function readField(w: Mupdf.PDFWidget, page: number): FieldInfo | null {
  const obj = w.getObject()
  if ((w.getFlags() & HIDDEN) !== 0) return null
  const kind = KINDS[w.getFieldType()]
  if (!kind) return null
  const flags = w.getFieldFlags()
  const [x0, y0, x1, y1] = w.getBounds()
  const da = obj.getInheritable('DA')
  const q = obj.getInheritable('Q')
  const tu = obj.getInheritable('TU')
  const values = rawValues(obj)
  const dv = obj.getInheritable('DV')
  const defaultValue = dv.isName() ? dv.asName() : dv.isString() ? dv.asString() : ''
  const isList = kind === 'list' || kind === 'combo'
  const labels = isList ? w.getOptions(false) : []
  const exports = isList ? w.getOptions(true) : []
  const on = kind === 'checkbox' || kind === 'radio' ? (onStates(obj)[0] ?? 'Yes') : ''
  const as = obj.get('AS')
  const maxLen = kind === 'text' ? w.getMaxLen() : 0
  return {
    id: obj.asIndirect(),
    page,
    rect: [x0, y0, x1, y1],
    name: w.getName(),
    kind,
    // A signature field's value is its signature dictionary: "signed", or "" while empty (M9).
    value:
      kind === 'signature'
        ? obj.getInheritable('V').isDictionary()
          ? 'signed'
          : ''
        : kind === 'checkbox' || kind === 'radio'
          ? (values[0] ?? 'Off')
          : (values[0] ?? ''),
    values,
    defaultValue,
    options: labels.map((label, i) => ({ label, value: exports[i] ?? label })),
    onValue: on,
    checked: on !== '' && as.isName() && as.asName() === on,
    multiline: (flags & FF.multiline) !== 0,
    comb: kind === 'text' && (flags & FF.comb) !== 0,
    maxLen: maxLen > 0 ? maxLen : 0,
    password: kind === 'text' && (flags & FF.password) !== 0,
    readOnly: (flags & FF.readOnly) !== 0,
    required: (flags & FF.required) !== 0,
    multiSelect: kind === 'list' && (flags & FF.multiSelect) !== 0,
    editable: kind === 'combo' && (flags & FF.edit) !== 0,
    action: kind === 'button' ? (buttonAction(obj)?.kind ?? null) : null,
    fontSize: da.isString() ? fontSize(da.asString()) : 0,
    align: q.isNumber() ? (Math.min(2, Math.max(0, Math.round(q.asNumber()))) as 0 | 1 | 2) : 0,
    tooltip: tu.isString() ? tu.asString() : ''
  }
}

/** The page's fields, in its tab order (/Tabs). */
export function pageFields(doc: Mupdf.PDFDocument, page: number): FieldInfo[] {
  if (!pageHasWidgets(doc, page)) return []
  const out: FieldInfo[] = []
  for (const w of doc.loadPage(page).getWidgets()) {
    const f = readField(w, page)
    if (f) out.push(f)
  }
  return tabOrder(out, doc.findPage(page).get('Tabs'))
}

/**
 * Sorts a page's fields: /Tabs R by rows (top to bottom, then left to
 * right), C by columns; otherwise (S, or none) as they are in /Annots.
 */
function tabOrder(fields: FieldInfo[], tabs: Mupdf.PDFObject): FieldInfo[] {
  const t = tabs.isName() ? tabs.asName() : ''
  // Fields whose tops are this close (points) count as one row.
  const ROW = 4
  if (t === 'R')
    return [...fields].sort((a, b) =>
      Math.abs(a.rect[1] - b.rect[1]) > ROW ? a.rect[1] - b.rect[1] : a.rect[0] - b.rect[0]
    )
  if (t === 'C')
    return [...fields].sort((a, b) =>
      Math.abs(a.rect[0] - b.rect[0]) > ROW ? a.rect[0] - b.rect[0] : a.rect[1] - b.rect[1]
    )
  return fields
}

/** Every field in the document, in tab order (page by page). */
export function formIndex(doc: Mupdf.PDFDocument): FieldRef[] {
  const out: FieldRef[] = []
  for (let p = 0; p < doc.countPages(); p++) {
    for (const f of pageFields(doc, p)) {
      out.push({
        id: f.id,
        page: p,
        rect: f.rect,
        name: f.name,
        kind: f.kind,
        readOnly: f.readOnly,
        required: f.required
      })
    }
  }
  return out
}

/** What the form bar says: fields, scripts that won't run, XFA. */
export function formInfo(doc: Mupdf.PDFDocument): FormInfo {
  const root = doc.getTrailer().get('Root')
  // get() on a missing (Null) object throws (D-003).
  const form = root.get('AcroForm')
  const fields = form.isDictionary() ? form.get('Fields') : form
  const hasXfa = form.isDictionary() && !form.get('XFA').isNull()
  const fieldCount = fields.isArray() ? fields.length : 0
  const xfa = !hasXfa
    ? 'none'
    : fieldCount === 0 || root.get('NeedsRendering').isBoolean()
      ? 'pure'
      : 'hybrid'
  return { fields: fieldCount, scripts: hasScripts(doc), xfa }
}

/** JavaScript anywhere a reader would run it: document scripts, the open action, fields and widgets. */
function hasScripts(doc: Mupdf.PDFDocument): boolean {
  const root = doc.getTrailer().get('Root')
  const isJs = (a: Mupdf.PDFObject): boolean => a.isDictionary() && a.get('S').asName() === 'JavaScript'
  const aaHasJs = (aa: Mupdf.PDFObject): boolean => {
    let found = false
    if (aa.isDictionary())
      aa.forEach((v) => {
        if (isJs(v)) found = true
      })
    return found
  }
  if (!root.get('Names', 'JavaScript').isNull()) return true
  if (isJs(root.get('OpenAction')) || aaHasJs(root.get('AA'))) return true
  // Fields (and their kids, which are the widgets of merged fields too).
  const seen = new Set<number>()
  const walk = (node: Mupdf.PDFObject, depth: number): boolean => {
    if (!node.isDictionary() || depth > 32) return false
    if (node.isIndirect()) {
      if (seen.has(node.asIndirect())) return false
      seen.add(node.asIndirect())
    }
    if (aaHasJs(node.get('AA')) || isJs(node.get('A'))) return true
    const kids = node.get('Kids')
    if (!kids.isArray()) return false
    for (let i = 0; i < kids.length; i++) if (walk(kids.get(i), depth + 1)) return true
    return false
  }
  const fields = root.get('AcroForm', 'Fields')
  if (fields.isArray()) for (let i = 0; i < fields.length; i++) if (walk(fields.get(i), 0)) return true
  return false
}
