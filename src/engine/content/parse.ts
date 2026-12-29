/**
 * Content-stream tokenizer and parser (D-008). MuPDF.js has no
 * `page.process()`, so reading and rewriting page content is done here:
 * a stream becomes a list of operations, each with its operands and its
 * byte range in the source, so edits can splice the original bytes and
 * leave everything else exactly as it was.
 */

export interface PdfName {
  readonly kind: 'name'
  readonly name: string
}
export interface PdfString {
  readonly kind: 'string'
  readonly bytes: Uint8Array
  readonly hex: boolean
}
export type Operand =
  | number
  | boolean
  | null
  | PdfName
  | PdfString
  | readonly Operand[]
  | { readonly kind: 'dict'; readonly entries: Readonly<Record<string, Operand>> }

export interface InlineImage {
  /** The BI … ID dictionary, keys without the slash. */
  readonly dict: Readonly<Record<string, Operand>>
  /** The image data: [dataStart, dataEnd) in the source. */
  readonly dataStart: number
  readonly dataEnd: number
}

export interface Operation {
  readonly op: string
  readonly operands: readonly Operand[]
  /** [start, end) in the source: from the first operand to the end of the operator (EI for inline images). */
  readonly start: number
  readonly end: number
  readonly inline?: InlineImage
}

export class ContentSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number
  ) {
    super(`${message} at byte ${offset}`)
    this.name = 'ContentSyntaxError'
  }
}

const isWhite = (c: number): boolean => c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32
const isDelim = (c: number): boolean =>
  c === 40 ||
  c === 41 ||
  c === 60 ||
  c === 62 ||
  c === 91 ||
  c === 93 ||
  c === 123 ||
  c === 125 ||
  c === 47 ||
  c === 37
const isRegular = (c: number): boolean => !isWhite(c) && !isDelim(c)

/** Image colour components by inline colour-space name (abbreviated or full). */
const COMPONENTS: Readonly<Record<string, number>> = {
  G: 1,
  DeviceGray: 1,
  CalGray: 1,
  I: 1,
  Indexed: 1,
  RGB: 3,
  DeviceRGB: 3,
  CalRGB: 3,
  CMYK: 4,
  DeviceCMYK: 4
}

type Token =
  | { t: 'value'; v: Operand; start: number }
  | { t: 'open'; c: '[' | '<<'; start: number }
  | { t: 'close'; c: ']' | '>>'; start: number }
  | { t: 'keyword'; word: string; start: number; end: number }

/** Arrays and dictionaries inside each other, and an unbroken word, past these are damage or an attack (D-047). */
const MAX_NESTING = 256
const MAX_WORD = 1024

/** Splits content bytes into operations. Throws ContentSyntaxError on input it can't make sense of. */
export function parseContent(src: Uint8Array): Operation[] {
  const n = src.length
  let i = 0

  const skipSpace = (): void => {
    while (i < n) {
      const c = src[i] ?? 0
      if (isWhite(c)) i++
      else if (c === 37) {
        // % comment to the end of the line
        while (i < n && src[i] !== 10 && src[i] !== 13) i++
      } else break
    }
  }

  const readName = (): PdfName => {
    i++ // '/'
    let name = ''
    while (i < n && isRegular(src[i] ?? 0)) {
      const c = src[i] ?? 0
      if (c === 35 && i + 2 < n) {
        const hex = String.fromCharCode(src[i + 1] ?? 0, src[i + 2] ?? 0)
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          name += String.fromCharCode(parseInt(hex, 16))
          i += 3
          continue
        }
      }
      name += String.fromCharCode(c)
      i++
    }
    return { kind: 'name', name }
  }

  const readLiteral = (): PdfString => {
    const start = i
    i++ // '('
    const out: number[] = []
    let depth = 1
    while (i < n) {
      const c = src[i] ?? 0
      if (c === 92) {
        const d = src[i + 1] ?? 0
        i += 2
        if (d === 110) out.push(10)
        else if (d === 114) out.push(13)
        else if (d === 116) out.push(9)
        else if (d === 98) out.push(8)
        else if (d === 102) out.push(12)
        else if (d === 13) {
          // Line continuation: backslash + CR (LF)
          if (src[i] === 10) i++
        } else if (d === 10) {
          // continuation
        } else if (d >= 48 && d <= 55) {
          let v = d - 48
          for (let k = 0; k < 2 && (src[i] ?? 0) >= 48 && (src[i] ?? 0) <= 55; k++)
            v = v * 8 + ((src[i++] ?? 48) - 48)
          out.push(v & 0xff)
        } else out.push(d)
        continue
      }
      if (c === 40) depth++
      if (c === 41 && --depth === 0) {
        i++
        return { kind: 'string', bytes: Uint8Array.from(out), hex: false }
      }
      out.push(c)
      i++
    }
    throw new ContentSyntaxError('Unterminated string', start)
  }

  const readHex = (): PdfString => {
    const start = i
    i++ // '<'
    let digits = ''
    while (i < n && src[i] !== 62) {
      const c = src[i] ?? 0
      if (!isWhite(c)) {
        const ch = String.fromCharCode(c)
        if (!/[0-9a-fA-F]/.test(ch)) throw new ContentSyntaxError('Bad hex string', start)
        digits += ch
      }
      i++
    }
    if (i >= n) throw new ContentSyntaxError('Unterminated hex string', start)
    i++ // '>'
    if (digits.length % 2) digits += '0'
    const bytes = new Uint8Array(digits.length / 2)
    for (let k = 0; k < bytes.length; k++) bytes[k] = parseInt(digits.slice(k * 2, k * 2 + 2), 16)
    return { kind: 'string', bytes, hex: true }
  }

  const next = (): Token | null => {
    skipSpace()
    if (i >= n) return null
    const start = i
    const c = src[i] ?? 0
    if (c === 47) return { t: 'value', v: readName(), start }
    if (c === 40) return { t: 'value', v: readLiteral(), start }
    if (c === 60) {
      if (src[i + 1] === 60) {
        i += 2
        return { t: 'open', c: '<<', start }
      }
      return { t: 'value', v: readHex(), start }
    }
    if (c === 62) {
      if (src[i + 1] === 62) {
        i += 2
        return { t: 'close', c: '>>', start }
      }
      throw new ContentSyntaxError('Unexpected >', start)
    }
    if (c === 91) {
      i++
      return { t: 'open', c: '[', start }
    }
    if (c === 93) {
      i++
      return { t: 'close', c: ']', start }
    }
    if (c === 123 || c === 125 || c === 41)
      throw new ContentSyntaxError(`Unexpected ${String.fromCharCode(c)}`, start)
    // A regular token: number, true/false/null, or an operator.
    while (i < n && isRegular(src[i] ?? 0)) i++
    if (i - start > MAX_WORD) throw new ContentSyntaxError('A word is too long', start)
    const word = String.fromCharCode(...src.subarray(start, i))
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: 'value', v: Number(word), start }
    if (word === 'true' || word === 'false') return { t: 'value', v: word === 'true', start }
    if (word === 'null') return { t: 'value', v: null, start }
    return { t: 'keyword', word, start, end: i }
  }

  /** Reads the rest of an array or dictionary whose opening token was just read. */
  const readComposite = (open: '[' | '<<', at: number, depth = 1): Operand => {
    if (depth > MAX_NESTING) throw new ContentSyntaxError('Nested too deep', at)
    const items: Operand[] = []
    for (;;) {
      const tok = next()
      if (!tok) throw new ContentSyntaxError(`Unterminated ${open === '[' ? 'array' : 'dictionary'}`, at)
      if (tok.t === 'close') {
        if ((tok.c === ']') !== (open === '[')) throw new ContentSyntaxError('Mismatched brackets', tok.start)
        break
      }
      if (tok.t === 'open') items.push(readComposite(tok.c, tok.start, depth + 1))
      else if (tok.t === 'value') items.push(tok.v)
      // Some producers write operator-like words in arrays (rare); keep them as names.
      else items.push({ kind: 'name', name: tok.word })
    }
    if (open === '[') return items
    const entries: Record<string, Operand> = {}
    for (let k = 0; k + 1 < items.length; k += 2) {
      const key = items[k]
      if (key && typeof key === 'object' && 'kind' in key && key.kind === 'name')
        entries[key.name] = items[k + 1] ?? null
    }
    return { kind: 'dict', entries }
  }

  /** BI was read: the dictionary up to ID, the data, then EI. */
  const readInline = (start: number): Operation => {
    const dict: Record<string, Operand> = {}
    for (;;) {
      const tok = next()
      if (!tok) throw new ContentSyntaxError('Unterminated inline image', start)
      if (tok.t === 'keyword' && tok.word === 'ID') break
      if (
        tok.t !== 'value' ||
        !tok.v ||
        typeof tok.v !== 'object' ||
        !('kind' in tok.v) ||
        tok.v.kind !== 'name'
      )
        throw new ContentSyntaxError('Bad inline image dictionary', tok.start)
      const key = tok.v.name
      const v = next()
      if (!v || v.t === 'close' || v.t === 'keyword')
        throw new ContentSyntaxError('Bad inline image value', start)
      dict[key] = v.t === 'open' ? readComposite(v.c, v.start) : v.v
    }
    i++ // the single whitespace after ID
    const dataStart = i
    const end = (at: number): number | null => {
      // EI must be a token of its own: whitespace (or end) after it.
      let k = at
      while (k < n && isWhite(src[k] ?? 0)) k++
      if (src[k] === 69 && src[k + 1] === 73 && (k + 2 >= n || !isRegular(src[k + 2] ?? 0))) return k
      return null
    }
    // Unfiltered data has a known length; use it, since the data may contain "EI".
    const num = (key: string, alt: string): number | null => {
      const v = dict[key] ?? dict[alt]
      return typeof v === 'number' ? v : null
    }
    const filter = dict['F'] ?? dict['Filter']
    const w = num('W', 'Width')
    const h = num('H', 'Height')
    const mask = dict['IM'] ?? dict['ImageMask']
    const bpc = mask === true ? 1 : num('BPC', 'BitsPerComponent')
    const cs = dict['CS'] ?? dict['ColorSpace']
    const comps =
      mask === true
        ? 1
        : cs && typeof cs === 'object' && 'kind' in cs && cs.kind === 'name'
          ? COMPONENTS[cs.name]
          : undefined
    let ei: number | null = null
    let dataEnd = -1
    if ((filter === undefined || (Array.isArray(filter) && filter.length === 0)) && w && h && bpc && comps) {
      const len = Math.ceil((w * comps * bpc) / 8) * h
      ei = end(dataStart + len)
      if (ei !== null) dataEnd = dataStart + len
    }
    if (ei === null) {
      // Filtered (or unknown) data: the first EI with whitespace before it; that one separator isn't data.
      for (let k = dataStart + 1; k < n - 1; k++)
        if (
          src[k] === 69 &&
          src[k + 1] === 73 &&
          isWhite(src[k - 1] ?? 0) &&
          (k + 2 >= n || !isRegular(src[k + 2] ?? 0))
        ) {
          ei = k
          dataEnd = k - 1
          break
        }
    }
    if (ei === null) throw new ContentSyntaxError('Inline image without EI', start)
    i = ei + 2
    return { op: 'BI', operands: [], start, end: i, inline: { dict, dataStart, dataEnd } }
  }

  const ops: Operation[] = []
  let operands: Operand[] = []
  let first = -1
  for (;;) {
    const tok = next()
    if (!tok) break
    if (first < 0) first = tok.start
    if (tok.t === 'value') operands.push(tok.v)
    else if (tok.t === 'open') operands.push(readComposite(tok.c, tok.start))
    else if (tok.t === 'close') throw new ContentSyntaxError('Unexpected closing bracket', tok.start)
    else if (tok.word === 'BI') {
      ops.push(readInline(first))
      operands = []
      first = -1
    } else {
      ops.push({ op: tok.word, operands, start: first, end: tok.end })
      operands = []
      first = -1
    }
  }
  // Operands with no operator at the very end are ignored, as viewers do.
  return ops
}
