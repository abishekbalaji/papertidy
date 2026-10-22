import type { Operand, Operation } from './parse'

/**
 * Writing content streams (D-008): operands and operations back to bytes,
 * and splicing edits into a stream so untouched operations keep their
 * original bytes.
 */

const fmtNum = (v: number): string => {
  if (Number.isInteger(v)) return String(v)
  // Enough precision for coordinates; no exponent notation (not PDF syntax).
  const s = v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')
  return s === '-0' ? '0' : s
}

const NAME_SAFE = /^[!-~]$/

function nameText(name: string): string {
  let out = '/'
  for (const ch of name) {
    const c = ch.charCodeAt(0)
    out +=
      NAME_SAFE.test(ch) && !'()<>[]{}/%#'.includes(ch) ? ch : `#${(c & 0xff).toString(16).padStart(2, '0')}`
  }
  return out
}

function stringText(bytes: Uint8Array, hex: boolean): string {
  if (hex) return `<${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}>`
  let out = '('
  for (const b of bytes) {
    if (b === 40 || b === 41 || b === 92) out += `\\${String.fromCharCode(b)}`
    else if (b === 10) out += '\\n'
    else if (b === 13) out += '\\r'
    else if (b < 32 || b > 126) out += `\\${b.toString(8).padStart(3, '0')}`
    else out += String.fromCharCode(b)
  }
  return `${out})`
}

export function operandText(o: Operand): string {
  if (o === null) return 'null'
  if (typeof o === 'number') return fmtNum(o)
  if (typeof o === 'boolean') return o ? 'true' : 'false'
  if (Array.isArray(o)) return `[${o.map(operandText).join(' ')}]`
  const v = o as Exclude<Operand, number | boolean | null | readonly Operand[]>
  if (v.kind === 'name') return nameText(v.name)
  if (v.kind === 'string') return stringText(v.bytes, v.hex)
  return `<<${Object.entries(v.entries)
    .map(([k, e]) => `${nameText(k)} ${operandText(e)}`)
    .join(' ')}>>`
}

const latin1 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length)
  for (let k = 0; k < s.length; k++) out[k] = s.charCodeAt(k) & 0xff
  return out
}

/** One operation as bytes. Inline images need their source for the data. */
export function operationBytes(op: Operation, src: Uint8Array): Uint8Array {
  if (op.inline) {
    const head = `BI ${Object.entries(op.inline.dict)
      .map(([k, v]) => `${nameText(k)} ${operandText(v)}`)
      .join(' ')} ID `
    const data = src.subarray(op.inline.dataStart, op.inline.dataEnd)
    return concat([latin1(head), data, latin1('\nEI')])
  }
  return latin1([...op.operands.map(operandText), op.op].join(' '))
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export const text = latin1

/**
 * `src` with some operations replaced: `changes` maps an operation's index
 * to its replacement bytes (empty to delete it). Everything else, including
 * whitespace and comments between operations, is copied as it was.
 */
export function spliceOperations(
  src: Uint8Array,
  ops: readonly Operation[],
  changes: ReadonlyMap<number, Uint8Array>
): Uint8Array {
  const parts: Uint8Array[] = []
  let at = 0
  const sorted = [...changes.keys()].sort((a, b) => a - b)
  for (const index of sorted) {
    const op = ops[index]
    const bytes = changes.get(index)
    if (!op || !bytes) continue
    parts.push(src.subarray(at, op.start), bytes)
    at = op.end
  }
  parts.push(src.subarray(at))
  return concat(parts)
}

/** Every operation written from the model (no source bytes reused but inline image data). */
export function writeOperations(ops: readonly Operation[], src: Uint8Array): Uint8Array {
  const nl = latin1('\n')
  return concat(ops.flatMap((op) => [operationBytes(op, src), nl]))
}
