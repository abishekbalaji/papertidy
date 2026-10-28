import type * as Mupdf from 'mupdf'
import { readPageContent, writePageContent } from '../content/page-content'
import { parseContent, type Operand, type Operation } from '../content/parse'
import { spliceOperations } from '../content/write'

/**
 * Grayscale for page content (M12, D-035; owner's answer 3): the simple
 * colours — `rg`/`RG`, `k`/`K`, and `sc`/`scn`/`SC`/`SCN` in RGB or CMYK
 * colour spaces (device or ICC) — become grey, in pages and the forms they
 * draw. Shadings, patterns, spot colours, inline images and comments keep
 * their colour; they are counted so the report can say so.
 */

type Space = 'gray' | 'rgb' | 'cmyk' | 'other'

interface ColorState {
  fill: Space
  stroke: Space
}

const MAX_DEPTH = 12
const enc = new TextEncoder()

const resolved = (o: Mupdf.PDFObject): Mupdf.PDFObject => (o.isNull() ? o : o.resolve())
const nameOf = (o: Operand | undefined): string | null =>
  o !== null && o !== undefined && typeof o === 'object' && 'kind' in o && o.kind === 'name' ? o.name : null
const nums = (ops: readonly Operand[]): number[] | null =>
  ops.every((o) => typeof o === 'number') ? (ops as number[]) : null

/** Luminance of RGB, and of CMYK by its naive RGB. */
export function grayOf(space: 'rgb' | 'cmyk', v: readonly number[]): number {
  const [a = 0, b = 0, c = 0, d = 0] = v
  const [r, g, bl] = space === 'rgb' ? [a, b, c] : [(1 - a) * (1 - d), (1 - b) * (1 - d), (1 - c) * (1 - d)]
  const y = Math.round((0.3 * r + 0.59 * g + 0.11 * bl) * 1e6) / 1e6
  return Math.min(1, Math.max(0, y))
}

const fmt = (n: number): string => String(Math.round(n * 1000) / 1000)

/** The colour space a `cs`/`CS` name selects, through the resources. */
function spaceOf(name: string, res: Mupdf.PDFObject): Space {
  if (name === 'DeviceGray') return 'gray'
  if (name === 'DeviceRGB') return 'rgb'
  if (name === 'DeviceCMYK') return 'cmyk'
  if (!res.isDictionary()) return 'other'
  const cs = resolved(res.get('ColorSpace', name))
  if (cs.isName()) return spaceOf(cs.asName(), res)
  if (!cs.isArray()) return 'other'
  const family = cs.get(0)
  const f = family.isName() ? family.asName() : ''
  if (f === 'ICCBased') {
    const n = resolved(cs.get(1)).get('N')
    const c = n.isNumber() ? n.asNumber() : 0
    return c === 1 ? 'gray' : c === 3 ? 'rgb' : c === 4 ? 'cmyk' : 'other'
  }
  if (f === 'CalRGB') return 'rgb'
  if (f === 'CalGray') return 'gray'
  return 'other'
}

interface Result {
  changed: number
  kept: number
}

/** The changes that turn `ops` grey (operation index → new bytes); counts into `result`. */
function grayOps(
  ops: readonly Operation[],
  res: Mupdf.PDFObject,
  result: Result,
  forms: (name: string) => void
): Map<number, Uint8Array> {
  const changes = new Map<number, Uint8Array>()
  let st: ColorState = { fill: 'gray', stroke: 'gray' }
  const stack: ColorState[] = []
  ops.forEach((op, i) => {
    const set = (text: string): void => {
      changes.set(i, enc.encode(text))
      result.changed++
    }
    switch (op.op) {
      case 'q':
        stack.push({ ...st })
        break
      case 'Q':
        st = stack.pop() ?? st
        break
      case 'rg':
      case 'RG':
      case 'k':
      case 'K': {
        const v = nums(op.operands)
        const space = op.op === 'rg' || op.op === 'RG' ? 'rgb' : 'cmyk'
        if (v) set(`${fmt(grayOf(space, v))} ${op.op === 'rg' || op.op === 'k' ? 'g' : 'G'}`)
        if (op.op === 'rg' || op.op === 'k') st.fill = 'gray'
        else st.stroke = 'gray'
        break
      }
      case 'g':
        st.fill = 'gray'
        break
      case 'G':
        st.stroke = 'gray'
        break
      case 'cs':
      case 'CS': {
        const n = nameOf(op.operands[0])
        const space = n ? spaceOf(n, res) : 'other'
        // The space is remembered (its later sc values are converted); DeviceGray is selected instead.
        if (space === 'rgb' || space === 'cmyk') set(`/DeviceGray ${op.op}`)
        if (op.op === 'cs') st.fill = space
        else st.stroke = space
        break
      }
      case 'sc':
      case 'scn':
      case 'SC':
      case 'SCN': {
        const fill = op.op === 'sc' || op.op === 'scn'
        const space = fill ? st.fill : st.stroke
        const v = nums(op.operands)
        if ((space === 'rgb' || space === 'cmyk') && v) set(`${fmt(grayOf(space, v))} ${op.op}`)
        else if (space === 'other') result.kept++
        break
      }
      case 'sh':
        result.kept++
        break
      case 'BI':
        result.kept++
        break
      case 'Do': {
        const n = nameOf(op.operands[0])
        if (n) forms(n)
        break
      }
    }
  })
  return changes
}

/** Turns page content (and the forms it draws) grey. Content that doesn't parse is left as it is. */
export function grayContent(doc: Mupdf.PDFDocument): Result {
  const result: Result = { changed: 0, kept: 0 }
  const done = new Set<number>()
  const visitForms = (res: Mupdf.PDFObject, depth: number) => (name: string) => {
    if (depth > MAX_DEPTH || !res.isDictionary()) return
    const x = res.get('XObject', name)
    if (!x.isStream() || !x.isIndirect()) return
    const sub = x.get('Subtype')
    if (!sub.isName() || sub.asName() !== 'Form' || done.has(x.asIndirect())) return
    done.add(x.asIndirect())
    const own = x.get('Resources')
    const formRes = own.isDictionary() ? own : res
    let src: Uint8Array
    let ops: Operation[]
    try {
      src = x.readStream().asUint8Array().slice()
      ops = parseContent(src)
    } catch {
      return
    }
    const changes = grayOps(ops, formRes, result, visitForms(formRes, depth + 1))
    if (changes.size > 0) {
      x.writeStream(spliceOperations(src, ops, changes))
      x.delete('Filter')
      x.delete('DecodeParms')
    }
  }
  for (let i = 0; i < doc.countPages(); i++) {
    let pc
    try {
      pc = readPageContent(doc, i)
    } catch {
      continue
    }
    let node = doc.findPage(i)
    let res = node.get('Resources')
    for (let k = 0; k < 64 && !res.isDictionary() && node.isDictionary(); k++) {
      node = node.get('Parent')
      res = node.isDictionary() ? node.get('Resources') : res
    }
    const changes = grayOps(pc.ops, res, result, visitForms(res, 1))
    if (changes.size > 0) writePageContent(doc, i, pc, changes)
  }
  return result
}
