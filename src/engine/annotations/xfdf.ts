import type * as Mupdf from 'mupdf'
import { childrenNamed, escapeXml, localName, parseXml, type XmlElement } from '@shared/util/xml'

/**
 * XFDF (ISO 19444-1) export and import of annotations (M4). Coordinates in
 * XFDF are PDF user space, which is what the annotation dictionaries hold,
 * so both directions work on the raw objects; MuPDF then draws appearances
 * for imported annotations.
 */

/** PDF subtype ↔ XFDF element name, for the types PaperTidy exchanges. */
const ELEMENTS: Readonly<Record<string, string>> = {
  Text: 'text',
  FreeText: 'freetext',
  Line: 'line',
  Square: 'square',
  Circle: 'circle',
  Polygon: 'polygon',
  PolyLine: 'polyline',
  Highlight: 'highlight',
  Underline: 'underline',
  StrikeOut: 'strikeout',
  Squiggly: 'squiggly',
  Stamp: 'stamp',
  Ink: 'ink',
  Caret: 'caret'
}
const SUBTYPES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(ELEMENTS).map(([k, v]) => [v, k])
)

const FLAG_NAMES: readonly [number, string][] = [
  [1, 'invisible'],
  [2, 'hidden'],
  [4, 'print'],
  [8, 'nozoom'],
  [16, 'norotate'],
  [32, 'noview'],
  [64, 'readonly'],
  [128, 'locked'],
  [256, 'togglenoview'],
  [512, 'lockedcontents']
]

const fmt = (n: number): string => String(Math.round(n * 1e4) / 1e4)

function numbers(o: Mupdf.PDFObject): number[] {
  const out: number[] = []
  if (!o.isArray()) return out
  for (let i = 0; i < o.length; i++) {
    const v = o.get(i)
    out.push(v.isNumber() ? v.asNumber() : 0)
  }
  return out
}

function text(o: Mupdf.PDFObject): string | null {
  return o.isString() ? o.asString() : o.isName() ? o.asName() : null
}

function hex(c: readonly number[]): string | null {
  let rgb: readonly number[]
  if (c.length === 1) rgb = [c[0] ?? 0, c[0] ?? 0, c[0] ?? 0]
  else if (c.length === 3) rgb = c
  else if (c.length === 4) {
    const [cy = 0, m = 0, y = 0, k = 0] = c
    rgb = [(1 - cy) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
  } else return null
  return `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
    .toUpperCase()}`
}

function fromHex(s: string | undefined): number[] | null {
  if (!s || !/^#[0-9a-fA-F]{6}$/.test(s)) return null
  return [1, 3, 5].map((i) => Math.round((parseInt(s.slice(i, i + 2), 16) / 255) * 1e4) / 1e4)
}

/** The name an annotation goes by in XFDF: its /NM, or one made from its object number. */
function nameOf(o: Mupdf.PDFObject): string {
  return text(o.get('NM')) ?? `papertidy-obj-${o.isIndirect() ? o.asIndirect() : 0}`
}

/** All annotations of the document as XFDF. `href` is the PDF's file name. */
export function exportXfdf(doc: Mupdf.PDFDocument, href: string): { xml: string; count: number } {
  const lines: string[] = []
  let count = 0
  for (let p = 0; p < doc.countPages(); p++) {
    const annots = doc.findPage(p).get('Annots')
    if (!annots.isArray()) continue
    for (let i = 0; i < annots.length; i++) {
      const a = annots.get(i)
      const subtype = text(a.get('Subtype')) ?? ''
      const el = ELEMENTS[subtype]
      if (!el) continue
      const attrs: [string, string][] = [['page', String(p)]]
      const add = (k: string, v: string | null | undefined): void => {
        if (v !== null && v !== undefined && v !== '') attrs.push([k, v])
      }
      add('rect', numbers(a.get('Rect')).map(fmt).join(','))
      add('name', nameOf(a))
      add('title', text(a.get('T')))
      add('subject', text(a.get('Subj')))
      add('creationdate', text(a.get('CreationDate')))
      add('date', text(a.get('M')))
      add('color', hex(numbers(a.get('C'))))
      add('interior-color', hex(numbers(a.get('IC'))))
      const ca = a.get('CA')
      if (ca.isNumber()) add('opacity', fmt(ca.asNumber()))
      const f = a.get('F')
      if (f.isNumber())
        add(
          'flags',
          FLAG_NAMES.filter(([bit]) => (f.asNumber() & bit) !== 0)
            .map(([, n]) => n)
            .join(',')
        )
      const bs = a.get('BS')
      const width = bs.isDictionary() && bs.get('W').isNumber() ? bs.get('W').asNumber() : null
      if (width !== null) add('width', fmt(width))
      if (bs.isDictionary() && text(bs.get('S')) === 'D') add('style', 'dash')
      add('icon', text(a.get('Name')))
      const irt = a.get('IRT')
      if (irt.isIndirect()) {
        add('inreplyto', nameOf(irt))
        add('replyType', text(a.get('RT')) === 'Group' ? 'group' : 'reply')
      }
      const state = text(a.get('State'))
      if (state) {
        add('state', state)
        add('statemodel', text(a.get('StateModel')))
      }
      if (['highlight', 'underline', 'strikeout', 'squiggly'].includes(el))
        add('coords', numbers(a.get('QuadPoints')).map(fmt).join(','))
      if (el === 'line') {
        const l = numbers(a.get('L'))
        add('start', `${fmt(l[0] ?? 0)},${fmt(l[1] ?? 0)}`)
        add('end', `${fmt(l[2] ?? 0)},${fmt(l[3] ?? 0)}`)
        const le = a.get('LE')
        if (le.isArray()) {
          add('head', text(le.get(0)))
          add('tail', text(le.get(1)))
        }
      }
      const kids: string[] = []
      const contents = text(a.get('Contents'))
      if (contents) kids.push(`<contents>${escapeXml(contents)}</contents>`)
      if (el === 'freetext') {
        const da = text(a.get('DA'))
        if (da) kids.push(`<defaultappearance>${escapeXml(da)}</defaultappearance>`)
      }
      if (el === 'polygon' || el === 'polyline') {
        const v = numbers(a.get('Vertices'))
        const pts: string[] = []
        for (let k = 0; k + 1 < v.length; k += 2) pts.push(`${fmt(v[k] ?? 0)},${fmt(v[k + 1] ?? 0)}`)
        kids.push(`<vertices>${pts.join(';')}</vertices>`)
      }
      if (el === 'ink') {
        const ink = a.get('InkList')
        const gestures: string[] = []
        if (ink.isArray())
          for (let s = 0; s < ink.length; s++) {
            const v = numbers(ink.get(s))
            const pts: string[] = []
            for (let k = 0; k + 1 < v.length; k += 2) pts.push(`${fmt(v[k] ?? 0)},${fmt(v[k + 1] ?? 0)}`)
            gestures.push(`<gesture>${pts.join(';')}</gesture>`)
          }
        kids.push(`<inklist>${gestures.join('')}</inklist>`)
      }
      const popup = a.get('Popup')
      if (popup.isDictionary()) {
        const open = popup.get('Open')
        kids.push(
          `<popup rect="${numbers(popup.get('Rect')).map(fmt).join(',')}" open="${open.isBoolean() && open.asBoolean() ? 'yes' : 'no'}"/>`
        )
      }
      const at = attrs.map(([k, v]) => `${k}="${escapeXml(v)}"`).join(' ')
      lines.push(kids.length > 0 ? `    <${el} ${at}>${kids.join('')}</${el}>` : `    <${el} ${at}/>`)
      count++
    }
  }
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">',
    '  <annots>',
    ...lines,
    '  </annots>',
    `  <f href="${escapeXml(href)}"/>`,
    '</xfdf>',
    ''
  ].join('\n')
  return { xml, count }
}

export class XfdfError extends Error {}

/** One annotation to import, read from XFDF (validated). */
interface Incoming {
  readonly el: XmlElement
  readonly subtype: string
  readonly page: number
  readonly name: string | null
}

const nums = (s: string | undefined, min: number): number[] | null => {
  if (s === undefined) return null
  const v = s
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number)
  return v.length >= min && v.every(Number.isFinite) ? v : null
}

/** Reads XFDF and lists what it would import. Throws XfdfError when it isn't usable XFDF. */
export function readXfdf(xml: string, pageCount: number): Incoming[] {
  let root: XmlElement
  try {
    root = parseXml(xml)
  } catch (err) {
    throw new XfdfError(err instanceof Error ? err.message : 'Not XML.')
  }
  if (localName(root.name) !== 'xfdf') throw new XfdfError('This isn’t an XFDF file (no <xfdf> element).')
  const out: Incoming[] = []
  for (const list of childrenNamed(root, 'annots'))
    for (const el of list.children) {
      const subtype = SUBTYPES[localName(el.name)]
      const page = Number(el.attrs['page'])
      if (!subtype || !Number.isInteger(page) || page < 0 || page >= pageCount) continue
      if (!nums(el.attrs['rect'], 4)) continue
      out.push({ el, subtype, page, name: el.attrs['name'] ?? null })
    }
  return out
}

/** The pages an XFDF import touches (for re-rendering). */
export function xfdfPages(xml: string, pageCount: number): number[] {
  try {
    return [...new Set(readXfdf(xml, pageCount).map((i) => i.page))]
  } catch {
    return []
  }
}

/**
 * Imports XFDF annotations: one with the name of an existing annotation on
 * its page replaces it; the rest are added. Replies are linked after all
 * are in. Returns the number imported.
 */
export function importXfdf(doc: Mupdf.PDFDocument, xml: string): number {
  const items = readXfdf(xml, doc.countPages())
  const byName = new Map<string, Mupdf.PDFObject>()
  const replies: [Mupdf.PDFObject, string, string][] = []
  for (const it of items) {
    const page = doc.loadPage(it.page)
    if (it.name) {
      const existing = page.getAnnotations().find((a) => text(a.getObject().get('NM')) === it.name)
      if (existing) page.deleteAnnotation(existing)
    }
    const a = page.createAnnotation(it.subtype as Mupdf.PDFAnnotationType)
    const o = a.getObject()
    const at = it.el.attrs
    const arr = (v: readonly number[]): Mupdf.PDFObject => {
      const x = doc.newArray()
      for (const n of v) x.push(n)
      return x
    }
    o.put('Rect', arr(nums(at['rect'], 4)?.slice(0, 4) ?? [0, 0, 0, 0]))
    if (it.name) o.put('NM', doc.newString(it.name))
    for (const [attr, key] of [
      ['title', 'T'],
      ['subject', 'Subj'],
      ['creationdate', 'CreationDate'],
      ['date', 'M'],
      ['state', 'State'],
      ['statemodel', 'StateModel']
    ] as const) {
      const v = at[attr]
      if (v) o.put(key, doc.newString(v))
    }
    const color = fromHex(at['color'])
    if (color) o.put('C', arr(color))
    const fill = fromHex(at['interior-color'])
    if (fill && ['Square', 'Circle', 'Polygon', 'Line', 'PolyLine'].includes(it.subtype))
      o.put('IC', arr(fill))
    const opacity = Number(at['opacity'])
    if (at['opacity'] !== undefined && Number.isFinite(opacity))
      o.put('CA', Math.min(1, Math.max(0, opacity)))
    if (at['flags']) {
      const names = at['flags'].split(/[\s,]+/)
      o.put(
        'F',
        FLAG_NAMES.filter(([, n]) => names.includes(n)).reduce((s, [bit]) => s | bit, 0)
      )
    }
    const width = Number(at['width'])
    if (at['width'] !== undefined && Number.isFinite(width) && width >= 0) {
      const bs = doc.newDictionary()
      bs.put('W', width)
      if (at['style'] === 'dash') bs.put('S', 'D')
      o.put('BS', bs)
    }
    if (at['icon'] && /^[A-Za-z]{1,32}$/.test(at['icon'])) o.put('Name', at['icon'])
    const contents = childrenNamed(it.el, 'contents')[0]?.text ?? at['contents']
    if (contents) o.put('Contents', doc.newString(contents))
    switch (it.subtype) {
      case 'Highlight':
      case 'Underline':
      case 'StrikeOut':
      case 'Squiggly': {
        const q = nums(at['coords'], 8)
        if (q) o.put('QuadPoints', arr(q.slice(0, q.length - (q.length % 8))))
        break
      }
      case 'Line': {
        const s = nums(at['start'], 2)
        const e = nums(at['end'], 2)
        if (s && e) o.put('L', arr([s[0] ?? 0, s[1] ?? 0, e[0] ?? 0, e[1] ?? 0]))
        const le = doc.newArray()
        le.push(at['head'] ?? 'None')
        le.push(at['tail'] ?? 'None')
        o.put('LE', le)
        break
      }
      case 'Polygon':
      case 'PolyLine': {
        const v = nums(childrenNamed(it.el, 'vertices')[0]?.text, 4)
        if (v) o.put('Vertices', arr(v))
        break
      }
      case 'Ink': {
        const ink = doc.newArray()
        for (const list of childrenNamed(it.el, 'inklist'))
          for (const g of childrenNamed(list, 'gesture')) {
            const v = nums(g.text, 2)
            if (v) ink.push(arr(v))
          }
        o.put('InkList', ink)
        break
      }
      case 'FreeText': {
        const da = childrenNamed(it.el, 'defaultappearance')[0]?.text ?? at['defaultappearance']
        o.put('DA', doc.newString(da ?? '0 g /Helv 12 Tf'))
        break
      }
    }
    const popup = childrenNamed(it.el, 'popup')[0]
    if (popup && it.subtype === 'Text') {
      const r = nums(popup.attrs['rect'], 4)
      if (r) a.setPopup(r.slice(0, 4) as unknown as Mupdf.Rect)
    }
    a.update()
    if (it.name) byName.set(it.name, o)
    const parent = at['inreplyto']
    if (parent) replies.push([o, parent, at['replyType'] === 'group' ? 'Group' : 'R'])
  }
  // A reply's annotation may already be in the document rather than in this XFDF.
  const existing = (name: string): Mupdf.PDFObject | undefined => {
    for (let p = 0; p < doc.countPages(); p++) {
      const annots = doc.findPage(p).get('Annots')
      if (!annots.isArray()) continue
      for (let i = 0; i < annots.length; i++) {
        const a = annots.get(i)
        if (nameOf(a) === name) return a
      }
    }
    return undefined
  }
  for (const [o, parent, rt] of replies) {
    const p = byName.get(parent) ?? existing(parent)
    if (p) {
      o.put('IRT', p)
      o.put('RT', rt)
    }
  }
  return items.length
}
