import { childrenNamed, escapeXml, localName, parseXml, type XmlElement } from '../util/xml'

/**
 * Form data files (M6): JSON (PaperTidy's own, simple), FDF and XFDF (Adobe's,
 * ISO 32000 12.7.8 and XFDF 3.0). Field names are full names
 * ("address.city"). Check boxes and radio buttons hold a state ("Off" or
 * their on-value), written as a PDF name in FDF.
 */

export interface FormEntry {
  readonly name: string
  readonly value: string | readonly string[]
  /** A check box or radio button state (a name in FDF). */
  readonly state?: boolean
}

export class FormDataError extends Error {}

const MAX_ENTRIES = 100_000

// --- JSON -------------------------------------------------------------------------------

export function toJson(entries: readonly FormEntry[], source: string): string {
  const fields: Record<string, string | readonly string[]> = {}
  for (const e of entries) fields[e.name] = e.value
  return `${JSON.stringify({ format: 'papertidy-form-data', version: 1, source, fields }, null, 2)}\n`
}

export function fromJson(text: string): FormEntry[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new FormDataError('This isn’t valid JSON.')
  }
  const fields =
    data !== null && typeof data === 'object' ? (data as Record<string, unknown>)['fields'] : undefined
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields))
    throw new FormDataError('This JSON has no "fields" object.')
  const out: FormEntry[] = []
  for (const [name, v] of Object.entries(fields as Record<string, unknown>)) {
    if (typeof v === 'string') out.push({ name, value: v })
    else if (typeof v === 'number' || typeof v === 'boolean') out.push({ name, value: String(v) })
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out.push({ name, value: v })
    if (out.length > MAX_ENTRIES) throw new FormDataError('This file has too many fields.')
  }
  return out
}

// --- XFDF -------------------------------------------------------------------------------

/** Fields nested by name parts, as Acrobat writes them. */
export function toXfdf(entries: readonly FormEntry[], href: string): string {
  interface Node {
    readonly kids: Map<string, Node>
    value?: string | readonly string[]
  }
  const root: Node = { kids: new Map() }
  for (const e of entries) {
    let node = root
    for (const part of e.name.split('.')) {
      let next = node.kids.get(part)
      if (!next) {
        next = { kids: new Map() }
        node.kids.set(part, next)
      }
      node = next
    }
    node.value = e.value
  }
  const lines: string[] = []
  const write = (node: Node, depth: number): void => {
    for (const [name, kid] of node.kids) {
      const pad = '  '.repeat(depth)
      lines.push(`${pad}<field name="${escapeXml(name)}">`)
      const values = kid.value === undefined ? [] : typeof kid.value === 'string' ? [kid.value] : kid.value
      for (const v of values) lines.push(`${pad}  <value>${escapeXml(v)}</value>`)
      write(kid, depth + 1)
      lines.push(`${pad}</field>`)
    }
  }
  write(root, 2)
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">',
    `  <f href="${escapeXml(href)}"/>`,
    '  <fields>',
    ...lines.map((l) => `  ${l}`),
    '  </fields>',
    '</xfdf>',
    ''
  ].join('\n')
}

export function fromXfdf(text: string): FormEntry[] {
  let root: XmlElement
  try {
    root = parseXml(text)
  } catch (err) {
    throw new FormDataError(err instanceof Error ? err.message : 'This isn’t XML.')
  }
  if (localName(root.name) !== 'xfdf') throw new FormDataError('This isn’t an XFDF file.')
  const out: FormEntry[] = []
  const walk = (el: XmlElement, prefix: string, depth: number): void => {
    if (depth > 64) return
    for (const f of childrenNamed(el, 'field')) {
      const part = f.attrs['name'] ?? ''
      const name = prefix ? `${prefix}.${part}` : part
      const values = childrenNamed(f, 'value').map((v) => v.text)
      if (values.length === 1) out.push({ name, value: values[0] ?? '' })
      else if (values.length > 1) out.push({ name, value: values })
      if (out.length > MAX_ENTRIES) throw new FormDataError('This file has too many fields.')
      walk(f, name, depth + 1)
    }
  }
  for (const fields of childrenNamed(root, 'fields')) walk(fields, '', 0)
  return out
}

// --- FDF --------------------------------------------------------------------------------

/** A PDF string: literal when plain ASCII, else UTF-16BE hex with a byte order mark. */
function pdfString(s: string): string {
  if (/^[\x20-\x7e\r\n\t]*$/.test(s)) {
    return `(${s
      .replace(/[\\()]/g, (c) => `\\${c}`)
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n')
      .replace(/\t/g, '\\t')})`
  }
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

/** A PDF name: characters outside ! to ~ and delimiters as #xx (UTF-8 bytes). */
function pdfName(s: string): string {
  let out = '/'
  for (const b of new TextEncoder().encode(s)) {
    const c = String.fromCharCode(b)
    out += b < 0x21 || b > 0x7e || '#()<>[]{}/%'.includes(c) ? `#${b.toString(16).padStart(2, '0')}` : c
  }
  return out
}

/** An FDF file (ASCII only), fields flat by full name. */
export function toFdf(entries: readonly FormEntry[], href: string): string {
  const fields = entries.map((e) => {
    const v =
      e.state && typeof e.value === 'string'
        ? pdfName(e.value)
        : typeof e.value === 'string'
          ? pdfString(e.value)
          : `[${e.value.map(pdfString).join(' ')}]`
    return `<< /T ${pdfString(e.name)} /V ${v} >>`
  })
  return [
    '%FDF-1.2',
    '1 0 obj',
    `<< /FDF << /F ${pdfString(href)} /Fields [`,
    ...fields,
    '] >> >>',
    'endobj',
    'trailer',
    '<< /Root 1 0 R >>',
    '%%EOF',
    ''
  ].join('\n')
}

type PdfValue =
  string | number | boolean | null | { readonly name: string } | PdfValue[] | Map<string, PdfValue>

/** Reads the PDF objects of an FDF file: enough syntax for form data (no streams kept). */
class FdfReader {
  private i = 0
  private depth = 0
  constructor(private readonly b: Uint8Array) {}

  private ws(): void {
    const b = this.b
    while (this.i < b.length) {
      const c = b[this.i] ?? 0
      if (c === 0x25) {
        while (this.i < b.length && b[this.i] !== 0x0a && b[this.i] !== 0x0d) this.i++
      } else if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00) this.i++
      else break
    }
  }

  /** The next value, or undefined at the end. Keywords other than true/false/null come back as names in `kw`. */
  next(): PdfValue | { kw: string } | undefined {
    this.ws()
    const b = this.b
    if (this.i >= b.length) return undefined
    const c = String.fromCharCode(b[this.i] ?? 0)
    if (c === '(') return this.literal()
    if (c === '/') return { name: this.name() }
    if (c === '[') {
      this.i++
      if (++this.depth > 64) throw new FormDataError('This FDF is nested too deeply.')
      const arr: PdfValue[] = []
      for (;;) {
        this.ws()
        if (b[this.i] === 0x5d) {
          this.i++
          break
        }
        const v = this.next()
        if (v === undefined) throw new FormDataError('This FDF file is cut short.')
        if (typeof v === 'object' && v !== null && 'kw' in v) {
          // "n g R": a reference; FDF form data doesn't need them.
          if (v.kw === 'R') arr.splice(-2, 2, null)
          continue
        }
        arr.push(v)
      }
      this.depth--
      return arr
    }
    if (c === '<' && b[this.i + 1] === 0x3c) {
      this.i += 2
      if (++this.depth > 64) throw new FormDataError('This FDF is nested too deeply.')
      const dict = new Map<string, PdfValue>()
      for (;;) {
        this.ws()
        if (b[this.i] === 0x3e && b[this.i + 1] === 0x3e) {
          this.i += 2
          break
        }
        const k = this.next()
        if (k === undefined) throw new FormDataError('This FDF file is cut short.')
        if (typeof k !== 'object' || k === null || !('name' in k))
          throw new FormDataError('This FDF file is damaged.')
        let v = this.next()
        if (v === undefined) throw new FormDataError('This FDF file is cut short.')
        // A reference "n g R" as a value.
        if (typeof v === 'number') {
          const save = this.i
          const g = this.next()
          const r = this.next()
          if (typeof g === 'number' && typeof r === 'object' && r !== null && 'kw' in r && r.kw === 'R')
            v = null
          else this.i = save
        }
        if (typeof v === 'object' && v !== null && 'kw' in v) continue
        dict.set(k.name, v)
      }
      this.depth--
      return dict
    }
    if (c === '<') return this.hex()
    if (/[0-9+\-.]/.test(c)) {
      const m = /^[+-]?(\d+\.?\d*|\.\d+)/.exec(this.text(this.i, 32))
      if (!m) throw new FormDataError('This FDF file is damaged.')
      this.i += m[0].length
      return Number(m[0])
    }
    const word = /^[A-Za-z]+/.exec(this.text(this.i, 32))?.[0]
    if (!word) {
      this.i++
      return { kw: c }
    }
    this.i += word.length
    if (word === 'true') return true
    if (word === 'false') return false
    if (word === 'null') return null
    if (word === 'stream') {
      // Skip to endstream: form data never lives in streams.
      const end = this.find('endstream')
      this.i = end < 0 ? b.length : end + 'endstream'.length
    }
    return { kw: word }
  }

  private text(from: number, n: number): string {
    return String.fromCharCode(...this.b.subarray(from, Math.min(this.b.length, from + n)))
  }

  private find(s: string): number {
    outer: for (let k = this.i; k <= this.b.length - s.length; k++) {
      for (let j = 0; j < s.length; j++) if (this.b[k + j] !== s.charCodeAt(j)) continue outer
      return k
    }
    return -1
  }

  private name(): string {
    const b = this.b
    this.i++
    const bytes: number[] = []
    while (this.i < b.length) {
      const c = b[this.i] ?? 0
      if (c <= 0x20 || '()<>[]{}/%'.includes(String.fromCharCode(c))) break
      if (c === 0x23) {
        const h = parseInt(this.text(this.i + 1, 2), 16)
        bytes.push(Number.isNaN(h) ? 0x23 : h)
        this.i += Number.isNaN(h) ? 1 : 3
      } else {
        bytes.push(c)
        this.i++
      }
    }
    return new TextDecoder().decode(new Uint8Array(bytes))
  }

  private literal(): string {
    const b = this.b
    this.i++
    const out: number[] = []
    let nest = 1
    while (this.i < b.length) {
      let c = b[this.i++] ?? 0
      if (c === 0x5c) {
        const e = b[this.i++] ?? 0
        const map: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 }
        if (map[e] !== undefined) c = map[e]
        else if (e >= 0x30 && e <= 0x37) {
          let v = e - 0x30
          for (let k = 0; k < 2 && (b[this.i] ?? 0) >= 0x30 && (b[this.i] ?? 0) <= 0x37; k++)
            v = v * 8 + ((b[this.i++] ?? 0x30) - 0x30)
          c = v & 0xff
        } else if (e === 0x0d || e === 0x0a) {
          if (e === 0x0d && b[this.i] === 0x0a) this.i++
          continue
        } else c = e
        out.push(c)
        continue
      }
      if (c === 0x28) nest++
      if (c === 0x29 && --nest === 0) break
      out.push(c)
    }
    return decodeText(new Uint8Array(out))
  }

  private hex(): string {
    const b = this.b
    this.i++
    let digits = ''
    while (this.i < b.length && b[this.i] !== 0x3e) {
      const c = String.fromCharCode(b[this.i++] ?? 0)
      if (/[0-9a-fA-F]/.test(c)) digits += c
    }
    this.i++
    if (digits.length % 2) digits += '0'
    const bytes = new Uint8Array(digits.length / 2)
    for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(digits.slice(k * 2, k * 2 + 2), 16)
    return decodeText(bytes)
  }
}

/** PDF text strings: UTF-16BE with a byte order mark, UTF-8 with one, else PDFDocEncoding (≈ Latin-1). */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder().decode(bytes.subarray(3))
  return String.fromCharCode(...bytes)
}

export function fromFdf(bytes: Uint8Array): FormEntry[] {
  if (!String.fromCharCode(...bytes.subarray(0, 1024)).includes('%FDF-'))
    throw new FormDataError('This isn’t an FDF file.')
  const r = new FdfReader(bytes)
  let fdf: Map<string, PdfValue> | undefined
  for (;;) {
    const v = r.next()
    if (v === undefined) break
    if (v instanceof Map) {
      const inner = v.get('FDF')
      if (inner instanceof Map) {
        fdf = inner
        break
      }
    }
  }
  if (!fdf) throw new FormDataError('This FDF file has no form data.')
  const out: FormEntry[] = []
  const walk = (fields: PdfValue | undefined, prefix: string, depth: number): void => {
    if (!Array.isArray(fields) || depth > 64) return
    for (const f of fields) {
      if (!(f instanceof Map)) continue
      const t = f.get('T')
      const part = typeof t === 'string' ? t : ''
      const name = prefix && part ? `${prefix}.${part}` : prefix || part
      const v = f.get('V')
      const one = (x: PdfValue | undefined): string | null =>
        typeof x === 'string' ? x : x !== null && typeof x === 'object' && 'name' in x ? x.name : null
      if (Array.isArray(v)) {
        const values = v.map(one).filter((x): x is string => x !== null)
        out.push({ name, value: values })
      } else if (v !== undefined) {
        const s = one(v)
        const isName = v !== null && typeof v === 'object' && 'name' in v
        if (s !== null) out.push(isName ? { name, value: s, state: true } : { name, value: s })
      }
      if (out.length > MAX_ENTRIES) throw new FormDataError('This file has too many fields.')
      walk(f.get('Kids'), name, depth + 1)
    }
  }
  walk(fdf.get('Fields'), '', 0)
  return out
}

/** Picks the reader by the file's name (falling back on what the bytes look like). */
export function readFormData(name: string, bytes: Uint8Array): FormEntry[] {
  const lower = name.toLowerCase()
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart()
  if (lower.endsWith('.fdf') || head.startsWith('%FDF-')) return fromFdf(bytes)
  const text = new TextDecoder().decode(bytes)
  if (lower.endsWith('.json') || head.startsWith('{')) return fromJson(text)
  return fromXfdf(text)
}
