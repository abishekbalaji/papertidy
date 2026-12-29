/**
 * A small XML reader for XFDF (M4), on purpose not a general parser.
 * Elements, attributes, text, CDATA, comments and processing instructions;
 * the five predefined entities and numeric character references. No DTDs
 * (refused outright), so no external entities or entity expansion, and
 * hard limits on depth, element count and attribute size. Errors throw
 * XmlError with a readable message.
 */

export interface XmlElement {
  readonly name: string
  readonly attrs: Readonly<Record<string, string>>
  readonly children: readonly XmlElement[]
  /** All direct text and CDATA, joined. */
  readonly text: string
}

export class XmlError extends Error {}

const MAX_DEPTH = 200
const MAX_ELEMENTS = 200_000
const MAX_ATTR = 10 * 1024 * 1024
const NAME = /^[A-Za-z_:][-A-Za-z0-9_:.]*/

const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);|&/g, (m, ent: string | undefined) => {
    if (!ent) throw new XmlError('A stray “&” in the text.')
    if (ent.startsWith('#')) {
      const code = ent[1] === 'x' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff)
        throw new XmlError(`Bad character reference ${m}.`)
      return String.fromCodePoint(code)
    }
    const v = ENTITIES[ent]
    if (v === undefined) throw new XmlError(`Unknown entity ${m} (only the predefined ones are allowed).`)
    return v
  })
}

interface Open {
  name: string
  attrs: Record<string, string>
  children: XmlElement[]
  text: string
}

export function parseXml(src: string): XmlElement {
  let i = 0
  let count = 0
  const stack: Open[] = []
  // Held in an object: it's set inside close(), which control-flow analysis can't see.
  const out: { root: XmlElement | null } = { root: null }

  const fail = (msg: string): never => {
    throw new XmlError(`${msg} (at character ${i}).`)
  }
  const close = (el: Open): void => {
    const done: XmlElement = { name: el.name, attrs: el.attrs, children: el.children, text: el.text }
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(done)
    else if (out.root) fail('More than one root element')
    else out.root = done
  }

  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt < 0) {
      if (src.slice(i).trim() !== '') {
        if (stack.length === 0) fail('Text outside the root element')
        const top = stack[stack.length - 1]
        if (top) top.text += decode(src.slice(i))
      }
      break
    }
    if (lt > i) {
      const text = src.slice(i, lt)
      const top = stack[stack.length - 1]
      if (top) top.text += decode(text)
      else if (text.trim() !== '') fail('Text outside the root element')
    }
    i = lt
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4)
      if (end < 0) fail('An unfinished comment')
      i = end + 3
    } else if (src.startsWith('<![CDATA[', i)) {
      const end = src.indexOf(']]>', i + 9)
      if (end < 0) fail('An unfinished CDATA section')
      const top = stack[stack.length - 1]
      if (!top) fail('CDATA outside the root element')
      else top.text += src.slice(i + 9, end)
      i = end + 3
    } else if (src.startsWith('<!', i)) {
      // <!DOCTYPE …> and anything else declaration-like: never.
      fail('Document type declarations are not accepted')
    } else if (src.startsWith('<?', i)) {
      const end = src.indexOf('?>', i + 2)
      if (end < 0) fail('An unfinished processing instruction')
      i = end + 2
    } else if (src.startsWith('</', i)) {
      const m = NAME.exec(src.slice(i + 2, i + 2 + 256))
      if (!m) fail('A bad closing tag')
      const name = m?.[0] ?? ''
      const end = src.indexOf('>', i)
      if (end < 0) fail('An unfinished closing tag')
      const top = stack.pop()
      if (!top || top.name !== name) fail(`</${name}> doesn’t close an open element`)
      else close(top)
      i = end + 1
    } else {
      const m = NAME.exec(src.slice(i + 1, i + 1 + 256))
      if (!m) fail('A bad tag')
      const name = m?.[0] ?? ''
      i += 1 + name.length
      const attrs: Record<string, string> = {}
      for (;;) {
        while (/\s/.test(src[i] ?? '')) i++
        const c = src[i]
        if (c === undefined) fail('An unfinished tag')
        if (c === '>' || c === '/') break
        const an = NAME.exec(src.slice(i, i + 256))
        if (!an) fail('A bad attribute name')
        const aname = an?.[0] ?? ''
        i += aname.length
        while (/\s/.test(src[i] ?? '')) i++
        if (src[i] !== '=') fail(`Attribute ${aname} has no value`)
        i++
        while (/\s/.test(src[i] ?? '')) i++
        const q = src[i]
        if (q !== '"' && q !== "'") fail(`Attribute ${aname} isn’t quoted`)
        const end = src.indexOf(q ?? '"', i + 1)
        if (end < 0) fail(`Attribute ${aname} isn’t closed`)
        if (end - i > MAX_ATTR) fail(`Attribute ${aname} is too long`)
        if (aname in attrs) fail(`Attribute ${aname} appears twice`)
        attrs[aname] = decode(src.slice(i + 1, end))
        i = end + 1
      }
      if (++count > MAX_ELEMENTS) fail('Too many elements')
      if (src[i] === '/') {
        if (src[i + 1] !== '>') fail('A bad self-closing tag')
        i += 2
        if (stack.length === 0 && out.root) fail('More than one root element')
        close({ name, attrs, children: [], text: '' })
      } else {
        i++
        if (stack.length >= MAX_DEPTH) fail('Elements nested too deeply')
        if (stack.length === 0 && out.root) fail('More than one root element')
        stack.push({ name, attrs, children: [], text: '' })
      }
    }
  }
  if (stack.length > 0) throw new XmlError(`<${stack[stack.length - 1]?.name ?? ''}> is never closed.`)
  if (!out.root) throw new XmlError('There is no root element.')
  return out.root
}

/** Escapes text for an attribute or element body. */
export function escapeXml(s: string): string {
  // Control characters (other than tab, newline, return) aren't allowed in XML 1.0 at all.
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0xfffe || c === 0xffff) continue
    out +=
      ch === '&'
        ? '&amp;'
        : ch === '<'
          ? '&lt;'
          : ch === '>'
            ? '&gt;'
            : ch === '"'
              ? '&quot;'
              : ch === "'"
                ? '&apos;'
                : ch
  }
  return out
}

/** Direct children named `name` (namespace prefixes ignored). */
export function childrenNamed(el: XmlElement, name: string): XmlElement[] {
  return el.children.filter((c) => localName(c.name) === name)
}

export function localName(name: string): string {
  const k = name.indexOf(':')
  return k < 0 ? name : name.slice(k + 1)
}
