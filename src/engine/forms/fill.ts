import type * as Mupdf from 'mupdf'
import type { EngineErrorCode } from '@shared/engine-types'
import type { FormEntry } from '@shared/document/form-data'
import { FF, pageHasWidgets, rawValues } from './forms'

/**
 * Filling form fields (M6), inside the caller's journal operation. MuPDF
 * sets values and rebuilds appearances (S24); PaperTidy enforces read-only,
 * /MaxLen and the choices, and draws list box selections (S25).
 */

export function findWidget(doc: Mupdf.PDFDocument, page: number, id: number): Mupdf.PDFWidget | null {
  if (!Number.isInteger(page) || page < 0 || page >= doc.countPages()) return null
  return (
    doc
      .loadPage(page)
      .getWidgets()
      .find((w) => w.getObject().asIndirect() === id) ?? null
  )
}

/** The field a widget belongs to: itself when it holds /T, else its parent. */
function fieldOf(widget: Mupdf.PDFObject): Mupdf.PDFObject {
  return widget.get('T').isNull() && !widget.get('Parent').isNull() ? widget.get('Parent') : widget
}

/** Every widget object of the widget's field (radio buttons, or one field shown in several places). */
function fieldWidgetObjects(widget: Mupdf.PDFObject): Mupdf.PDFObject[] {
  const field = fieldOf(widget)
  const kids = field.get('Kids')
  if (!kids.isArray()) return [widget]
  const out: Mupdf.PDFObject[] = []
  kids.forEach((k) => {
    if (k.get('Subtype').asName() === 'Widget') out.push(k)
  })
  return out.length > 0 ? out : [widget]
}

/** Page index of each page object number (built once per operation). */
function pageIndexOf(doc: Mupdf.PDFDocument): Map<number, number> {
  const map = new Map<number, number>()
  for (let i = 0; i < doc.countPages(); i++) map.set(doc.findPage(i).asIndirect(), i)
  return map
}

/** The pages showing the field (each widget's /P, else the page given). */
export function fieldPages(doc: Mupdf.PDFDocument, page: number, id: number): number[] {
  const w = findWidget(doc, page, id)
  if (!w) return [page]
  const pages = pageIndexOf(doc)
  const out = new Set<number>([page])
  for (const o of fieldWidgetObjects(w.getObject())) {
    const p = o.get('P')
    const i = p.isIndirect() ? pages.get(p.asIndirect()) : undefined
    if (i !== undefined) out.add(i)
  }
  return [...out].sort((a, b) => a - b)
}

/** Rebuilds the appearance of every widget of the field, on every page it's on. */
function updateField(doc: Mupdf.PDFDocument, page: number, w: Mupdf.PDFWidget): void {
  const ids = new Set(fieldWidgetObjects(w.getObject()).map((o) => (o.isIndirect() ? o.asIndirect() : -1)))
  for (const p of fieldPages(doc, page, w.getObject().asIndirect())) {
    for (const x of doc.loadPage(p).getWidgets()) {
      if (!ids.has(x.getObject().asIndirect())) continue
      x.update()
      if (x.getFieldType() === 'listbox') drawListSelection(x)
    }
  }
}

/**
 * A hybrid form's XFA part would make Acrobat show its own (old) data
 * instead of what's typed here, so the first change removes it (owner's
 * choice at M6 planning; S28).
 */
function dropXfa(doc: Mupdf.PDFDocument): void {
  const form = doc.getTrailer().get('Root', 'AcroForm')
  if (form.isDictionary() && !form.get('XFA').isNull()) form.delete('XFA')
}

/** Why a value can't go into the field, or null. */
export function checkValue(w: Mupdf.PDFWidget, value: string | readonly string[]): EngineErrorCode | null {
  if ((w.getFieldFlags() & FF.readOnly) !== 0) return 'FIELD_READ_ONLY'
  const type = w.getFieldType()
  if (type === 'text') return typeof value === 'string' ? null : 'BAD_VALUE'
  if (type === 'combobox' || type === 'listbox') {
    const values = typeof value === 'string' ? (value === '' ? [] : [value]) : [...value]
    const multi = type === 'listbox' && (w.getFieldFlags() & FF.multiSelect) !== 0
    if (values.length > 1 && !multi) return 'BAD_VALUE'
    const editable = type === 'combobox' && (w.getFieldFlags() & FF.edit) !== 0
    const allowed = new Set([...w.getOptions(true), ...w.getOptions(false)])
    return editable || values.every((v) => allowed.has(v)) ? null : 'BAD_VALUE'
  }
  return 'UNSUPPORTED'
}

/** Sets a text or choice field's value: text, one option, or several for a multi-select list. */
export function setFieldValue(
  doc: Mupdf.PDFDocument,
  page: number,
  w: Mupdf.PDFWidget,
  value: string | readonly string[]
): void {
  dropXfa(doc)
  const type = w.getFieldType()
  if (type === 'text') {
    const max = w.getMaxLen()
    const text = typeof value === 'string' ? value : ''
    // MuPDF doesn't enforce /MaxLen (D-003).
    w.setTextValue(max > 0 ? firstChars(text, max) : text)
  } else {
    const values = typeof value === 'string' ? (value === '' ? [] : [value]) : [...value]
    const exports = w.getOptions(true)
    const labels = w.getOptions(false)
    // Store export values (a label maps to its option's export value).
    const stored = values.map((v) => (exports.includes(v) ? v : (exports[labels.indexOf(v)] ?? v)))
    w.setChoiceValue(stored[0] ?? '')
    const field = fieldOf(w.getObject())
    if (stored.length > 1) {
      const arr = doc.newArray()
      for (const v of stored) arr.push(doc.newString(v))
      field.put('V', arr)
    }
    if (type === 'listbox') {
      const idx = doc.newArray()
      for (const v of stored) {
        const i = exports.indexOf(v)
        if (i >= 0) idx.push(i)
      }
      if (idx.length > 0) field.put('I', idx)
      else field.delete('I')
    }
  }
  updateField(doc, page, w)
}

/** Check boxes toggle; a radio button turns on (clicking it again leaves it on). */
export function toggleField(doc: Mupdf.PDFDocument, page: number, w: Mupdf.PDFWidget): void {
  dropXfa(doc)
  const isRadio = w.getFieldType() === 'radiobutton'
  const as = w.getObject().get('AS')
  const on = as.isName() && as.asName() !== 'Off'
  if (!(isRadio && on)) w.toggle()
  updateField(doc, page, w)
}

/**
 * MuPDF's list box appearance lists the options but never shows which are
 * chosen (S25). This adds the selection highlight Acrobat draws: a band
 * behind each chosen option, in the appearance MuPDF just built.
 */
export function drawListSelection(w: Mupdf.PDFWidget): void {
  const ap = w.getObject().get('AP', 'N')
  if (!ap.isStream()) return
  const content = ap.readStream().asString()
  const top = /BT[\s\S]*?(-?[\d.]+)\s+(-?[\d.]+)\s+Td/.exec(content)
  const step = /0\s+(-[\d.]+)\s+Td/.exec(content)
  const size = /\/\S+\s+([\d.]+)\s+Tf/.exec(content)
  const clip = /(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+re\s+W\s+n/.exec(content)
  if (!top || !step || !size || !clip) return
  const y0 = Number(top[2])
  const lh = -Number(step[1])
  const fs = Number(size[1])
  const x = Number(clip[1])
  const width = Number(clip[3])
  const exports = w.getOptions(true)
  const field = fieldOf(w.getObject())
  const chosen = new Set<number>()
  const v = field.get('V')
  const values: string[] = []
  if (v.isArray()) v.forEach((s) => values.push(s.isString() ? s.asString() : s.isName() ? s.asName() : ''))
  else if (v.isString()) values.push(v.asString())
  else if (v.isName()) values.push(v.asName())
  for (const s of values) {
    const i = exports.indexOf(s)
    if (i >= 0) chosen.add(i)
  }
  if (chosen.size === 0) return
  let bands = ''
  for (const i of chosen) {
    // Option i's baseline is y0 - (i + 1) * lh; its band covers the line, descenders included.
    const bottom = y0 - (i + 1) * lh - fs * 0.25
    bands += `${x} ${bottom.toFixed(3)} ${width} ${lh.toFixed(3)} re f\n`
  }
  // Acrobat's selection colour, under the text.
  const marked = content.replace(/(re\s+W\s+n\s*)/, `$1\nq 0.6 0.75 0.85 rg\n${bands}Q\n`)
  ap.writeStream(marked)
}

/** The first `n` characters as people see them (combining marks and emoji stay whole). */
function firstChars(text: string, n: number): string {
  const parts = Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text),
    (s) => s.segment
  )
  return parts.slice(0, n).join('')
}

/** Pages whose /Annots hold widgets. */
export function pagesWithFields(doc: Mupdf.PDFDocument): number[] {
  const out: number[] = []
  for (let p = 0; p < doc.countPages(); p++) if (pageHasWidgets(doc, p)) out.push(p)
  return out
}

/** What a push button does, as far as PaperTidy is concerned. */
export type ButtonAction =
  | { readonly kind: 'reset'; readonly fields: Mupdf.PDFObject | null; readonly exclude: boolean }
  | { readonly kind: 'submit' | 'script' | 'other' }

export function buttonAction(obj: Mupdf.PDFObject): ButtonAction | null {
  const a = obj.get('A')
  if (!a.isDictionary()) return obj.get('AA').isNull() ? null : { kind: 'script' }
  const s = a.get('S')
  const kind = s.isName() ? s.asName() : ''
  if (kind === 'ResetForm') {
    const fields = a.get('Fields')
    const flags = a.get('Flags')
    return {
      kind: 'reset',
      fields: fields.isArray() ? fields : null,
      exclude: flags.isNumber() && (Math.round(flags.asNumber()) & 1) === 1
    }
  }
  if (kind === 'SubmitForm') return { kind: 'submit' }
  if (kind === 'JavaScript') return { kind: 'script' }
  return { kind: 'other' }
}

/**
 * Resets fields to their defaults (/DV; cleared without one) and rebuilds
 * their appearances. `fields` (field objects or full names) with `exclude`
 * works as in a ResetForm action; null resets every field.
 */
export function resetFields(doc: Mupdf.PDFDocument, fields: Mupdf.PDFObject | null, exclude: boolean): void {
  dropXfa(doc)
  // Signature fields are never reset: resetting one removes its signature (M9). MuPDF's
  // "all except these" (exclude=true) resets nothing with a list (S26b, M9), so the fields to
  // reset are always listed.
  const all: Mupdf.PDFObject[] = []
  const byName = new Map<string, Mupdf.PDFObject>()
  const has = (arr: readonly Mupdf.PDFObject[], o: Mupdf.PDFObject): boolean =>
    arr.some((x) => x.asIndirect() === o.asIndirect())
  for (const p of pagesWithFields(doc))
    for (const w of doc.loadPage(p).getWidgets()) {
      const f = fieldOf(w.getObject())
      byName.set(w.getName(), f)
      if (w.getFieldType() !== 'signature' && !has(all, f)) all.push(f)
    }
  const named: Mupdf.PDFObject[] = []
  fields?.forEach((f) => {
    const target = f.isString() ? byName.get(f.asString()) : f
    if (target) named.push(target)
  })
  const chosen =
    fields === null ? all : exclude ? all.filter((f) => !has(named, f)) : all.filter((f) => has(named, f))
  if (chosen.length > 0) {
    const list = doc.newArray()
    for (const f of chosen) list.push(f)
    doc.resetForm(list, false)
  }
  for (const p of pagesWithFields(doc)) {
    for (const w of doc.loadPage(p).getWidgets()) {
      // A signature's appearance is the signer's: never rebuilt.
      if (w.getFieldType() === 'signature') continue
      w.update()
      if (w.getFieldType() === 'listbox') drawListSelection(w)
    }
  }
}

/** Every field's value by full name (export): text, choices, or a button's state. */
export function formValues(doc: Mupdf.PDFDocument): FormEntry[] {
  const out: FormEntry[] = []
  const seen = new Set<string>()
  for (const p of pagesWithFields(doc)) {
    for (const w of doc.loadPage(p).getWidgets()) {
      const name = w.getName()
      const type = w.getFieldType()
      if (seen.has(name) || type === 'signature' || type === 'button') continue
      seen.add(name)
      const values = rawValues(w.getObject())
      if (type === 'checkbox' || type === 'radiobutton')
        out.push({ name, value: values[0] ?? 'Off', state: true })
      else if (type === 'listbox' && values.length > 1) out.push({ name, value: values })
      else out.push({ name, value: values[0] ?? '' })
    }
  }
  return out
}

/**
 * Imports values by full name (JSON, FDF, XFDF). Like Acrobat, it fills
 * read-only fields too: it is the document's data. Names the document
 * doesn't have are left out (the caller lists them).
 */
export function importValues(doc: Mupdf.PDFDocument, entries: readonly FormEntry[]): void {
  const byName = new Map(entries.map((e) => [e.name, e.value]))
  const done = new Set<string>()
  for (const p of pagesWithFields(doc)) {
    for (const w of doc.loadPage(p).getWidgets()) {
      const name = w.getName()
      const value = byName.get(name)
      if (value === undefined) continue
      const type = w.getFieldType()
      const one = typeof value === 'string' ? value : (value[0] ?? '')
      if (type === 'checkbox' || type === 'radiobutton') {
        const obj = w.getObject()
        const as = obj.get('AS')
        const on = as.isName() && as.asName() !== 'Off'
        const states: string[] = []
        const n = obj.get('AP', 'N')
        if (n.isDictionary())
          n.forEach((_, k) => {
            if (String(k) !== 'Off') states.push(String(k))
          })
        const mine = states.includes(one)
        // A check box with one on-state takes any "on" value (Acrobat writes "Yes" or "On").
        const want = mine || (type === 'checkbox' && one !== 'Off' && one !== '' && states.length === 1)
        if (want !== on) {
          if (want) w.toggle()
          else if (type === 'checkbox') w.toggle()
          else {
            obj.put('AS', doc.newName('Off'))
            fieldOf(obj).put('V', doc.newName('Off'))
          }
        }
        w.update()
        continue
      }
      if (done.has(name)) continue
      done.add(name)
      if (type === 'text' || type === 'combobox' || type === 'listbox') setFieldValue(doc, p, w, value)
    }
  }
  dropXfa(doc)
}
