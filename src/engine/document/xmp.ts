/**
 * XMP metadata kept in step with the Info dictionary (M13, D-036).
 *
 * Workers have no XML parser, so the packet is edited as text: the
 * properties PaperTidy owns are removed wherever they are (element or
 * attribute form, with the usual prefixes), and one rdf:Description with
 * their new values goes in before </rdf:RDF>. Everything else in the packet
 * stays as it was. A packet that doesn't look like XMP (no rdf:RDF) is
 * replaced by a new one, and the caller says so.
 */

export interface XmpFields {
  readonly title: string
  readonly author: string
  readonly subject: string
  readonly keywords: string
  readonly producer: string
  readonly creatorTool: string
  /** ISO 8601 (XMP form), or null to leave the property out. */
  readonly created: string | null
  readonly modified: string
}

const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  pdf: 'http://ns.adobe.com/pdf/1.3/',
  xmp: 'http://ns.adobe.com/xap/1.0/'
} as const

/** The properties PaperTidy writes (and so removes first). */
const OWNED = [
  'dc:title',
  'dc:creator',
  'dc:description',
  'dc:subject',
  'pdf:Keywords',
  'pdf:Producer',
  'xmp:CreatorTool',
  'xmp:CreateDate',
  'xmp:ModifyDate',
  'xmp:MetadataDate'
] as const

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Keywords as a list: split on commas and semicolons. */
export const keywordList = (k: string): string[] =>
  k
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => s !== '')

function description(f: XmpFields): string {
  const lines: string[] = []
  const alt = (tag: string, v: string): void => {
    if (v !== '')
      lines.push(`   <${tag}><rdf:Alt><rdf:li xml:lang="x-default">${esc(v)}</rdf:li></rdf:Alt></${tag}>`)
  }
  const simple = (tag: string, v: string | null): void => {
    if (v !== null && v !== '') lines.push(`   <${tag}>${esc(v)}</${tag}>`)
  }
  alt('dc:title', f.title)
  if (f.author !== '')
    lines.push(`   <dc:creator><rdf:Seq><rdf:li>${esc(f.author)}</rdf:li></rdf:Seq></dc:creator>`)
  alt('dc:description', f.subject)
  const kw = keywordList(f.keywords)
  if (kw.length > 0)
    lines.push(
      `   <dc:subject><rdf:Bag>${kw.map((k) => `<rdf:li>${esc(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>`
    )
  simple('pdf:Keywords', f.keywords)
  simple('pdf:Producer', f.producer)
  simple('xmp:CreatorTool', f.creatorTool)
  simple('xmp:CreateDate', f.created)
  simple('xmp:ModifyDate', f.modified)
  simple('xmp:MetadataDate', f.modified)
  return (
    `  <rdf:Description rdf:about="" xmlns:dc="${NS.dc}" xmlns:pdf="${NS.pdf}" xmlns:xmp="${NS.xmp}">\n` +
    `${lines.join('\n')}\n  </rdf:Description>\n`
  )
}

/** A whole new packet with `f`. */
export function newPacket(f: XmpFields): string {
  return (
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n' +
    ` <rdf:RDF xmlns:rdf="${NS.rdf}">\n` +
    description(f) +
    ' </rdf:RDF>\n</x:xmpmeta>\n' +
    // Room to grow in place, as XMP writers leave.
    `${' '.repeat(99)}\n`.repeat(20) +
    '<?xpacket end="w"?>'
  )
}

/** Removes `prefix:name` as an element (with its content) and as an attribute. */
function removeProperty(xml: string, qname: string): string {
  const q = qname.replace(':', '\\:')
  const element = new RegExp(`<${q}(?:\\s[^>]*)?(?:/>|>[\\s\\S]*?</${q}\\s*>)`, 'g')
  const attribute = new RegExp(`\\s${q}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'g')
  return xml.replace(element, '').replace(attribute, '')
}

/** Descriptions left with nothing in them (after removal) go too. */
function dropEmptyDescriptions(xml: string): string {
  return xml
    .replace(/<rdf:Description\b[^>]*?\/>/g, (d) =>
      /\s[a-zA-Z]+:[a-zA-Z]+\s*=/.test(d.replace(/\s(xmlns(:\w+)?|rdf:about)\s*=\s*("[^"]*"|'[^']*')/g, ''))
        ? d
        : ''
    )
    .replace(/<rdf:Description\b[^>]*>\s*<\/rdf:Description>/g, (d) => {
      const attrs = d.replace(/\s(xmlns(:\w+)?|rdf:about)\s*=\s*("[^"]*"|'[^']*')/g, '')
      return /\s[a-zA-Z]+:[a-zA-Z]+\s*=/.test(attrs) ? d : ''
    })
}

/**
 * The packet with PaperTidy's properties set to `f`. `replaced` is true when
 * the old packet couldn't be edited and a new one was written instead.
 */
export function updateXmp(old: string | null, f: XmpFields): { xml: string; replaced: boolean } {
  if (old === null) return { xml: newPacket(f), replaced: false }
  const end = old.lastIndexOf('</rdf:RDF>')
  if (!/<rdf:RDF\b/.test(old) || end < 0) return { xml: newPacket(f), replaced: true }
  let xml = old
  for (const q of OWNED) xml = removeProperty(xml, q)
  xml = dropEmptyDescriptions(xml)
  const at = xml.lastIndexOf('</rdf:RDF>')
  return { xml: `${xml.slice(0, at)}${description(f)} ${xml.slice(at)}`, replaced: false }
}

/** Reads PaperTidy's properties back from a packet (for tests and checks); empty when absent. */
export function readXmp(xml: string): { title: string; author: string; subject: string; keywords: string } {
  const unesc = (s: string): string =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
  const first = (qname: string): string => {
    const m = new RegExp(`<${qname}(?:\\s[^>]*)?>([\\s\\S]*?)</${qname}>`).exec(xml)
    if (!m) return ''
    const li = /<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/.exec(m[1] ?? '')
    return unesc((li ? li[1] : m[1]) ?? '').trim()
  }
  return {
    title: first('dc:title'),
    author: first('dc:creator'),
    subject: first('dc:description'),
    keywords: first('pdf:Keywords')
  }
}
