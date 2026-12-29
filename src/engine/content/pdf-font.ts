import type * as Mupdf from 'mupdf'
import { winAnsiChar } from '../../shared/text/fonts'
import { mupdfModule } from '../annotations/annotations'

/**
 * Reading a font dictionary as the text-state interpreter needs it (X1,
 * S87): how a string splits into codes, each code's advance, and what
 * character each code stands for. MuPDF.js exposes none of this for fonts
 * already in a document, so it's read from the dictionary (PDF 32000 §9.6–
 * 9.10). Anything PaperTidy can't read (a CMap other than Identity, vertical
 * writing, a simple font with no widths that isn't a standard 14) leaves
 * `readable` false, and the text is replaced rather than edited in place.
 */
export interface PdfFont {
  readonly kind: 'simple' | 'type0' | 'type3'
  /** BaseFont without a subset prefix ("ABCDEF+"); for Type 3, "Type3". */
  readonly name: string
  readonly subset: boolean
  readonly embedded: boolean
  /** Codes, advances and characters can all be worked out. */
  readonly readable: boolean
  /** Why not, when it isn't. */
  readonly reason: string | null
  /** 1 for simple fonts, 2 for Identity-H. */
  readonly codeBytes: 1 | 2
  /** A code's horizontal advance in text space (1 = the font size). Null when unknown. */
  advance(code: number): number | null
  /** The character(s) a code stands for (ToUnicode, else the encoding), or null. */
  unicode(code: number): string | null
  /** The code that shows `ch` in this font, or null when it has none (or, in a subset, the glyph was left out). */
  codeFor(ch: string): number | null
  /** Word spacing (Tw) applies to this code: the single byte 32 of a simple font. */
  isSpace(code: number): boolean
  /** Every character `codeFor` finds a code for. */
  available(): string[]
}

const num = (o: Mupdf.PDFObject): number => (o.isNumber() ? o.asNumber() : 0)
const nameOf = (o: Mupdf.PDFObject): string => (o.isName() ? o.asName() : '')
/** A font descriptor has a font program (get on a null object throws: check first). */
const hasFontFile = (fd: Mupdf.PDFObject): boolean =>
  fd.isDictionary() && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => fd.get(k).isStream())

/** Standard 14 fonts by the names PDFs use for them (MuPDF draws unembedded ones with its own metrics-compatible fonts). */
function standard14(base: string): string | null {
  const b = base.replace(/[\s-]/g, '').toLowerCase()
  const bold = /bold|black|heavy/.test(b)
  const italic = /italic|oblique/.test(b)
  const style = (fam: 'Helvetica' | 'Times' | 'Courier'): string => {
    if (fam === 'Times')
      return bold && italic
        ? 'Times-BoldItalic'
        : bold
          ? 'Times-Bold'
          : italic
            ? 'Times-Italic'
            : 'Times-Roman'
    return bold && italic ? `${fam}-BoldOblique` : bold ? `${fam}-Bold` : italic ? `${fam}-Oblique` : fam
  }
  if (b.startsWith('helvetica') || b.startsWith('arial')) return style('Helvetica')
  if (b.startsWith('times')) return style('Times')
  if (b.startsWith('courier')) return style('Courier')
  if (b.startsWith('symbol')) return 'Symbol'
  if (b.startsWith('zapfdingbats')) return 'ZapfDingbats'
  return null
}

/** Glyph names to characters: AGL's for ASCII punctuation and digits, accented letters, uniXXXX and uXXXX. */
const AGL: Readonly<Record<string, string>> = {
  space: ' ',
  exclam: '!',
  quotedbl: '"',
  numbersign: '#',
  dollar: '$',
  percent: '%',
  ampersand: '&',
  quotesingle: "'",
  quoteright: '’',
  quoteleft: '‘',
  parenleft: '(',
  parenright: ')',
  asterisk: '*',
  plus: '+',
  comma: ',',
  hyphen: '-',
  period: '.',
  slash: '/',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  colon: ':',
  semicolon: ';',
  less: '<',
  equal: '=',
  greater: '>',
  question: '?',
  at: '@',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  asciicircum: '^',
  underscore: '_',
  grave: '`',
  braceleft: '{',
  bar: '|',
  braceright: '}',
  asciitilde: '~',
  endash: '–',
  emdash: '—',
  bullet: '•',
  ellipsis: '…',
  quotedblleft: '“',
  quotedblright: '”',
  germandbls: 'ß',
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  oslash: 'ø',
  Oslash: 'Ø',
  fi: 'ﬁ',
  fl: 'ﬂ',
  copyright: '©',
  registered: '®',
  trademark: '™',
  degree: '°',
  Euro: '€',
  sterling: '£',
  yen: '¥',
  section: '§',
  paragraph: '¶',
  minus: '−',
  multiply: '×',
  divide: '÷'
}
const ACCENTS: Readonly<Record<string, string>> = {
  acute: '́',
  grave: '̀',
  circumflex: '̂',
  dieresis: '̈',
  tilde: '̃',
  ring: '̊',
  cedilla: '̧',
  caron: '̌'
}

export function glyphNameChar(name: string): string | null {
  const known = AGL[name]
  if (known) return known
  if (/^[A-Za-z]$/.test(name)) return name
  const uni = /^uni([0-9A-Fa-f]{4})$/.exec(name) ?? /^u([0-9A-Fa-f]{4,6})$/.exec(name)
  if (uni?.[1]) return String.fromCodePoint(parseInt(uni[1], 16))
  const acc = /^([A-Za-z])(acute|grave|circumflex|dieresis|tilde|ring|cedilla|caron)$/.exec(name)
  if (acc?.[1] && acc[2]) return (acc[1] + (ACCENTS[acc[2]] ?? '')).normalize('NFC')
  return null
}

/** StandardEncoding's ASCII part (the two quotes differ from ASCII); the rest is left unknown. */
function standardChar(code: number): string | null {
  if (code === 0x27) return '’'
  if (code === 0x60) return '‘'
  return code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : null
}

function macRomanChar(code: number): string | null {
  return code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : null
}

/** A simple font's code → character map: its base encoding, then /Differences. */
function simpleEncoding(font: Mupdf.PDFObject, base14: string | null): Map<number, string> {
  const enc = font.get('Encoding')
  const baseName = enc.isName() ? enc.asName() : enc.isDictionary() ? nameOf(enc.get('BaseEncoding')) : ''
  const symbolic = base14 === 'Symbol' || base14 === 'ZapfDingbats'
  const baseChar =
    baseName === 'WinAnsiEncoding'
      ? winAnsiChar
      : baseName === 'MacRomanEncoding'
        ? macRomanChar
        : baseName === 'StandardEncoding' || (!symbolic && baseName === '')
          ? standardChar
          : (): null => null
  const out = new Map<number, string>()
  for (let c = 0; c < 256; c++) {
    const ch = baseChar(c)
    if (ch) out.set(c, ch)
  }
  const diff = enc.isDictionary() ? enc.get('Differences') : null
  if (diff?.isArray()) {
    let code = 0
    diff.forEach((v) => {
      if (v.isNumber()) code = v.asNumber()
      else if (v.isName()) {
        const ch = glyphNameChar(v.asName())
        if (ch) out.set(code, ch)
        else out.delete(code)
        code++
      }
    })
  }
  return out
}

/** A ToUnicode CMap's bfchar and bfrange entries. */
export function parseToUnicode(bytes: Uint8Array): Map<number, string> {
  const s = Array.from(bytes, (b) => String.fromCharCode(b)).join('')
  const out = new Map<number, string>()
  const hex = (h: string): number => parseInt(h, 16)
  const utf16 = (h: string): string => {
    const units: number[] = []
    for (let k = 0; k + 4 <= h.length; k += 4) units.push(parseInt(h.slice(k, k + 4), 16))
    return String.fromCharCode(...units)
  }
  for (const block of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of (block[1] ?? '').matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g))
      out.set(hex(m[1] ?? '0'), utf16(m[2] ?? ''))
  }
  for (const block of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of (block[1] ?? '').matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])/g
    )) {
      const lo = hex(m[1] ?? '0')
      const hi = Math.min(hex(m[2] ?? '0'), lo + 0xffff)
      const dst = m[3] ?? ''
      if (dst.startsWith('[')) {
        const items = [...dst.matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => utf16(x[1] ?? ''))
        for (let c = lo; c <= hi && c - lo < items.length; c++) out.set(c, items[c - lo] ?? '')
      } else {
        const first = dst.slice(1, -1)
        const units = utf16(first)
        if (units.length === 0) continue
        const lead = units.slice(0, -1)
        const last = units.charCodeAt(units.length - 1)
        for (let c = lo; c <= hi; c++) out.set(c, lead + String.fromCharCode(last + (c - lo)))
      }
    }
  }
  return out
}

function toUnicodeMap(font: Mupdf.PDFObject): Map<number, string> | null {
  const tu = font.get('ToUnicode')
  if (!tu.isStream()) return null
  try {
    return parseToUnicode(tu.readStream().asUint8Array())
  } catch {
    return null
  }
}

/** A Type 0 descendant's /W widths (in 1000ths) by CID. */
function cidWidths(desc: Mupdf.PDFObject): Map<number, number> {
  const out = new Map<number, number>()
  const w = desc.get('W')
  if (!w.isArray()) return out
  for (let k = 0; k < w.length;) {
    const first = w.get(k)
    const next = w.get(k + 1)
    if (!first.isNumber()) break
    if (next.isArray()) {
      next.forEach((v, j) => {
        out.set(first.asNumber() + Number(j), num(v))
      })
      k += 2
    } else {
      const last = num(next)
      const width = num(w.get(k + 2))
      for (let c = first.asNumber(); c <= last && c - first.asNumber() < 0x10000; c++) out.set(c, width)
      k += 3
    }
  }
  return out
}

function invert(map: ReadonlyMap<number, string>): Map<string, number> {
  const out = new Map<string, number>()
  for (const [code, ch] of map) if (!out.has(ch)) out.set(ch, code)
  return out
}

/** Reads a font dictionary; `cache` (by object number) saves reading a page's fonts twice. */
export function readPdfFont(font: Mupdf.PDFObject, cache?: Map<number, PdfFont>): PdfFont {
  const id = font.isIndirect() ? font.asIndirect() : null
  const hit = id === null ? undefined : cache?.get(id)
  if (hit) return hit
  const made = build(font.resolve())
  if (id !== null) cache?.set(id, made)
  return made
}

function build(font: Mupdf.PDFObject): PdfFont {
  const subtype = nameOf(font.get('Subtype'))
  const rawBase = nameOf(font.get('BaseFont'))
  const subset = /^[A-Z]{6}\+/.test(rawBase)
  const base = subset ? rawBase.slice(7) : rawBase
  const unreadable = (kind: PdfFont['kind'], reason: string): PdfFont => ({
    kind,
    name: base || subtype,
    subset,
    embedded: true,
    readable: false,
    reason,
    codeBytes: kind === 'type0' ? 2 : 1,
    advance: () => null,
    unicode: () => null,
    codeFor: () => null,
    isSpace: () => false,
    available: () => []
  })
  const tu = toUnicodeMap(font)

  if (subtype === 'Type0') {
    const enc = nameOf(font.get('Encoding'))
    const descendants = font.get('DescendantFonts')
    const desc = descendants.isArray() ? descendants.get(0) : descendants
    if (!desc.isDictionary()) return unreadable('type0', 'The font has no descendant font')
    const embedded = hasFontFile(desc.get('FontDescriptor'))
    if (enc !== 'Identity-H')
      return unreadable(
        'type0',
        enc === 'Identity-V' ? 'Vertical writing' : `Encoded with a ${enc || 'custom'} CMap`
      )
    if (!tu) return unreadable('type0', 'The font has no ToUnicode map')
    const widths = cidWidths(desc)
    const dw = desc.get('DW').isNumber() ? desc.get('DW').asNumber() : 1000
    const byChar = invert(tu)
    return {
      kind: 'type0',
      name: base,
      subset,
      embedded,
      readable: true,
      reason: null,
      codeBytes: 2,
      advance: (code) => (widths.get(code) ?? dw) / 1000,
      unicode: (code) => tu.get(code) ?? null,
      // A subset's /W lists the glyphs it kept: a code not in it was left out.
      codeFor: (ch) => {
        const code = byChar.get(ch)
        return code === undefined || (subset && !widths.has(code)) ? null : code
      },
      isSpace: () => false,
      available: () => [...byChar.keys()].filter((ch) => !subset || widths.has(byChar.get(ch) ?? -1))
    }
  }

  const fd = font.get('FontDescriptor')
  const embedded = hasFontFile(fd)
  const first = num(font.get('FirstChar'))
  const widthsObj = font.get('Widths')
  const widths: number[] = []
  if (widthsObj.isArray()) widthsObj.forEach((v) => widths.push(num(v)))
  const missing = fd.isDictionary() ? num(fd.get('MissingWidth')) : 0

  if (subtype === 'Type3') {
    const fm = font.get('FontMatrix')
    const scale = fm.isArray() ? num(fm.get(0)) : 0.001
    const enc = simpleEncoding(font, null)
    const chars = tu ?? enc
    return {
      kind: 'type3',
      name: 'Type3',
      subset: false,
      embedded: true,
      readable: false,
      reason: 'A Type 3 font (glyphs drawn by the document)',
      codeBytes: 1,
      advance: (code) => {
        const w = widths[code - first]
        return w === undefined ? null : w * scale
      },
      unicode: (code) => chars.get(code) ?? null,
      codeFor: () => null,
      isSpace: (code) => code === 32,
      available: () => []
    }
  }

  const b14 = embedded ? null : standard14(base)
  const enc = simpleEncoding(font, b14)
  const chars = tu ?? enc
  let builtin: Mupdf.Font | null = null
  if (widths.length === 0 && b14) builtin = new (mupdfModule().Font)(b14)
  if (widths.length === 0 && !builtin) return unreadable('simple', 'The font has no widths')
  const advance = (code: number): number | null => {
    const w = widths[code - first]
    if (w !== undefined) return w / 1000
    if (builtin) {
      const ch = enc.get(code)
      if (!ch) return null
      const gid = builtin.encodeCharacter(ch)
      return gid === 0 && ch !== ' ' ? null : builtin.advanceGlyph(gid)
    }
    return missing / 1000
  }
  const byChar = invert(enc)
  // The encoding has the character, and (for a subset, or widths with gaps) the code has a width.
  const codeFor = (ch: string): number | null => {
    const code = byChar.get(ch)
    if (code === undefined) return null
    if (builtin) return advance(code) === null ? null : code
    const w = widths[code - first]
    return w === undefined || (subset && w === 0) ? null : code
  }
  return {
    kind: 'simple',
    name: base,
    subset,
    embedded,
    readable: true,
    reason: null,
    codeBytes: 1,
    advance,
    unicode: (code) => chars.get(code) ?? null,
    codeFor,
    isSpace: (code) => code === 32,
    available: () => [...byChar.keys()].filter((ch) => codeFor(ch) !== null)
  }
}
