import type * as Mupdf from 'mupdf'
import type { EngineErrorCode, FieldProps, NewFieldKind } from '@shared/engine-types'
import { mupdfModule } from '../annotations/annotations'
import { drawListSelection, findWidget, pagesWithFields } from './fill'
import { FF } from './forms'

/**
 * The form designer (M6 Part B): new fields, their properties, deleting
 * them. Fields are made the way S29 proved: a widget annotation, the field
 * keys through PDFObject, /AcroForm /Fields and /DR, then update().
 */

const BASE: Readonly<Record<NewFieldKind, string>> = {
  text: 'Text',
  checkbox: 'Check Box',
  radio: 'Radio Group',
  combo: 'Dropdown',
  signature: 'Signature'
}

/** The field a widget belongs to: itself when it holds /T, else its parent. */
function fieldOf(widget: Mupdf.PDFObject): Mupdf.PDFObject {
  return widget.get('T').isNull() && !widget.get('Parent').isNull() ? widget.get('Parent') : widget
}

/** /AcroForm with /Fields, a default appearance and Helvetica in /DR. */
function ensureForm(doc: Mupdf.PDFDocument): Mupdf.PDFObject {
  const root = doc.getTrailer().get('Root')
  let form = root.get('AcroForm')
  if (!form.isDictionary()) {
    form = doc.addObject(doc.newDictionary())
    root.put('AcroForm', form)
  }
  if (!form.get('Fields').isArray()) form.put('Fields', doc.newArray())
  if (form.get('DA').isNull()) form.put('DA', doc.newString('/Helv 0 Tf 0 g'))
  let dr = form.get('DR')
  if (!dr.isDictionary()) {
    dr = doc.newDictionary()
    form.put('DR', dr)
  }
  let fonts = dr.get('Font')
  if (!fonts.isDictionary()) {
    fonts = doc.newDictionary()
    dr.put('Font', fonts)
  }
  const m = mupdfModule()
  if (fonts.get('Helv').isNull()) fonts.put('Helv', doc.addSimpleFont(new m.Font('Helvetica')))
  if (fonts.get('ZaDb').isNull()) fonts.put('ZaDb', doc.addSimpleFont(new m.Font('ZapfDingbats')))
  return form
}

/** Every full field name in the document. */
function allNames(doc: Mupdf.PDFDocument): Set<string> {
  const out = new Set<string>()
  for (const p of pagesWithFields(doc)) for (const w of doc.loadPage(p).getWidgets()) out.add(w.getName())
  return out
}

/** "Text 1", "Text 2"…: the first name not taken. */
function freeName(doc: Mupdf.PDFDocument, kind: NewFieldKind): string {
  const taken = allNames(doc)
  let n = 1
  while (taken.has(`${BASE[kind]} ${n}`)) n++
  return `${BASE[kind]} ${n}`
}

/** A new radio button's on-state: "Choice 1", "Choice 2"… within its group. */
function freeChoice(group: Mupdf.PDFObject): string {
  const used = new Set<string>()
  const kids = group.get('Kids')
  if (kids.isArray())
    kids.forEach((k) => {
      const n = k.get('AP', 'N')
      if (n.isDictionary())
        n.forEach((_, key) => {
          if (String(key) !== 'Off') used.add(String(key))
        })
    })
  let n = 1
  while (used.has(`Choice ${n}`)) n++
  return `Choice ${n}`
}

/**
 * A new field drawn at `rect` (page space). A radio button joins the radio
 * group of `group` (a widget id on the page) or starts a new group.
 * Returns the new widget's id.
 */
export function addField(
  doc: Mupdf.PDFDocument,
  page: number,
  kind: NewFieldKind,
  rect: readonly [number, number, number, number],
  group: number | null
): number {
  const form = ensureForm(doc)
  const fields = form.get('Fields')
  const s = (v: string): Mupdf.PDFObject => doc.newString(v)
  const n = (v: string): Mupdf.PDFObject => doc.newName(v)
  const a = doc.loadPage(page).createAnnotation('Widget')
  a.setRect([...rect])
  const o = a.getObject()
  // A grey border and white background, so the field shows in every viewer.
  o.put('MK', doc.addObject({ BC: [0.6, 0.6, 0.6], BG: [1, 1, 1] }))
  o.put('BS', doc.addObject({ W: 1, S: n('S') }))
  o.put('F', 4)
  if (kind === 'radio') {
    const existing = group === null ? null : findWidget(doc, page, group)
    let parent = existing && existing.getFieldType() === 'radiobutton' ? fieldOf(existing.getObject()) : null
    if (!parent) {
      parent = doc.addObject({
        FT: n('Btn'),
        T: s(freeName(doc, 'radio')),
        Ff: FF.radio | FF.noToggleToOff,
        Kids: doc.newArray(),
        V: n('Off')
      })
      fields.push(parent)
    }
    const choice = freeChoice(parent)
    o.put('Parent', parent)
    o.put('DA', s('/ZaDb 0 Tf 0 g'))
    o.put('MK', doc.addObject({ BC: [0.6, 0.6, 0.6], BG: [1, 1, 1], CA: s('l') }))
    o.put('AS', n('Off'))
    const nDict = doc.newDictionary()
    nDict.put(choice, doc.newNull())
    nDict.put('Off', doc.newNull())
    o.put('AP', doc.addObject({ N: nDict }))
    parent.get('Kids').push(o)
  } else {
    o.put('T', s(freeName(doc, kind)))
    fields.push(o)
    if (kind === 'text') {
      o.put('FT', n('Tx'))
      o.put('DA', s('/Helv 0 Tf 0 g'))
    } else if (kind === 'checkbox') {
      o.put('FT', n('Btn'))
      o.put('DA', s('/ZaDb 0 Tf 0 g'))
      o.put('MK', doc.addObject({ BC: [0.6, 0.6, 0.6], BG: [1, 1, 1], CA: s('4') }))
      o.put('V', n('Off'))
      o.put('AS', n('Off'))
    } else if (kind === 'combo') {
      o.put('FT', n('Ch'))
      o.put('Ff', FF.combo)
      o.put('DA', s('/Helv 0 Tf 0 g'))
      const opt = doc.newArray()
      for (const v of ['Choice 1', 'Choice 2']) opt.push(s(v))
      o.put('Opt', opt)
    } else {
      o.put('FT', n('Sig'))
    }
  }
  a.update()
  return o.asIndirect()
}

/** Why the properties can't be set, or null. */
export function checkProps(
  doc: Mupdf.PDFDocument,
  page: number,
  id: number,
  props: FieldProps
): EngineErrorCode | null {
  const w = findWidget(doc, page, id)
  if (!w) return 'FIELD_NOT_FOUND'
  if (props.name !== undefined) {
    const name = props.name.trim()
    if (!name || name.includes('.') || name.length > 200) return 'BAD_NAME'
    const own = w.getName()
    if (name !== own && allNames(doc).has(name)) return 'NAME_TAKEN'
  }
  if (props.fontSize !== undefined && !(props.fontSize >= 0 && props.fontSize <= 200)) return 'UNSUPPORTED'
  if (props.options !== undefined && (props.options.length === 0 || props.options.length > 1000))
    return 'UNSUPPORTED'
  if (props.exportValue !== undefined && !/^[^\s/()<>[\]{}%#][^/()<>[\]{}%#]*$/.test(props.exportValue))
    return 'BAD_NAME'
  return null
}

/** Sets a field's properties and rebuilds its widgets' appearances. */
export function setFieldProps(doc: Mupdf.PDFDocument, page: number, id: number, props: FieldProps): void {
  const w = findWidget(doc, page, id)
  if (!w) return
  const obj = w.getObject()
  const field = fieldOf(obj)
  const type = w.getFieldType()
  if (props.name !== undefined) field.put('T', doc.newString(props.name.trim()))
  if (props.required !== undefined || props.multiline !== undefined) {
    const ff = field.get('Ff')
    let flags = ff.isNumber() ? Math.round(ff.asNumber()) : 0
    if (props.required !== undefined) flags = props.required ? flags | FF.required : flags & ~FF.required
    if (props.multiline !== undefined && type === 'text')
      flags = props.multiline ? flags | FF.multiline : flags & ~FF.multiline
    field.put('Ff', flags)
  }
  if (props.fontSize !== undefined) {
    const da = obj.getInheritable('DA')
    const current = da.isString() ? da.asString() : '/Helv 0 Tf 0 g'
    const next = /\d+(\.\d+)?\s+Tf/.test(current)
      ? current.replace(/\d+(\.\d+)?\s+Tf/, `${props.fontSize} Tf`)
      : `/Helv ${props.fontSize} Tf 0 g`
    obj.put('DA', doc.newString(next))
  }
  if (props.options !== undefined && (type === 'combobox' || type === 'listbox')) {
    const opt = doc.newArray()
    for (const v of props.options) opt.push(doc.newString(v))
    field.put('Opt', opt)
    const v = field.get('V')
    if (v.isString() && !props.options.includes(v.asString())) field.delete('V')
  }
  if (props.defaultValue !== undefined) {
    if (type === 'checkbox' || type === 'radiobutton') {
      field.put('DV', doc.newName(props.defaultValue || 'Off'))
    } else {
      field.put('DV', doc.newString(props.defaultValue))
      // A new default shows in an empty field.
      const v = field.get('V')
      if (v.isNull() || (v.isString() && v.asString() === '')) {
        if (type === 'text') w.setTextValue(props.defaultValue)
        else if (props.defaultValue) w.setChoiceValue(props.defaultValue)
      }
    }
  }
  if (props.exportValue !== undefined && (type === 'checkbox' || type === 'radiobutton')) {
    const n = obj.get('AP', 'N')
    const old: string[] = []
    if (n.isDictionary())
      n.forEach((_, k) => {
        if (String(k) !== 'Off') old.push(String(k))
      })
    const from = old[0]
    if (from && from !== props.exportValue) {
      for (const which of ['N', 'D']) {
        const dict = obj.get('AP', which)
        if (dict.isDictionary() && !dict.get(from).isNull()) {
          dict.put(props.exportValue, dict.get(from))
          dict.delete(from)
        }
      }
      const as = obj.get('AS')
      if (as.isName() && as.asName() === from) obj.put('AS', doc.newName(props.exportValue))
      const v = field.get('V')
      if (v.isName() && v.asName() === from) field.put('V', doc.newName(props.exportValue))
    }
  }
  // Every widget of the field shows the change.
  const ids = new Set<number>()
  const kids = field.get('Kids')
  if (kids.isArray()) kids.forEach((k) => ids.add(k.asIndirect()))
  else ids.add(obj.asIndirect())
  for (const p of pagesWithFields(doc))
    for (const x of doc.loadPage(p).getWidgets()) {
      if (!ids.has(x.getObject().asIndirect())) continue
      x.update()
      if (x.getFieldType() === 'listbox') drawListSelection(x)
    }
}

/** Deletes widgets; a field with no widgets left goes from /AcroForm too. */
export function deleteFields(doc: Mupdf.PDFDocument, page: number, ids: readonly number[]): void {
  const form = doc.getTrailer().get('Root', 'AcroForm')
  const fields = form.isDictionary() ? form.get('Fields') : null
  const removeFrom = (arr: Mupdf.PDFObject | null, obj: Mupdf.PDFObject): void => {
    if (!arr?.isArray()) return
    for (let i = arr.length - 1; i >= 0; i--) if (arr.get(i).asIndirect() === obj.asIndirect()) arr.delete(i)
  }
  for (const id of ids) {
    const w = findWidget(doc, page, id)
    if (!w) continue
    const obj = w.getObject()
    const parent = obj.get('T').isNull() ? obj.get('Parent') : null
    // Deleting one at a time, re-reading the page (D-003: deleting while looping skips some).
    doc.loadPage(page).deleteAnnotation(w)
    if (parent?.isDictionary()) {
      removeFrom(parent.get('Kids'), obj)
      const kids = parent.get('Kids')
      if (!kids.isArray() || kids.length === 0) removeFrom(fields, parent)
    } else removeFrom(fields, obj)
  }
}
