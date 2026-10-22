import { walkOperations, type MarkedContent } from './gstate'
import type { Operand, Operation } from './parse'

/** A marked-content section: BMC/BDC at `begin` to its EMC at `end` (operation indices). */
export interface MarkedSection {
  readonly begin: number
  readonly end: number
  readonly tag: string
  readonly properties: Operand | null
}

/** Every marked-content section, outermost first; unclosed ones run to the end. */
export function markedSections(ops: readonly Operation[]): MarkedSection[] {
  const out: MarkedSection[] = []
  const open: { begin: number; mc: MarkedContent }[] = []
  walkOperations(ops, (op, index) => {
    if (op.op === 'BMC' || op.op === 'BDC') {
      const tag = op.operands[0]
      open.push({
        begin: index,
        mc: {
          tag: tag && typeof tag === 'object' && 'kind' in tag && tag.kind === 'name' ? tag.name : '',
          properties: op.op === 'BDC' ? (op.operands[1] ?? null) : null
        }
      })
    } else if (op.op === 'EMC') {
      const top = open.pop()
      if (top) out.push({ begin: top.begin, end: index, ...top.mc })
    }
  })
  for (const o of open) out.push({ begin: o.begin, end: ops.length - 1, ...o.mc })
  return out.sort((a, b) => a.begin - b.begin)
}

/** A dictionary operand's entry, if it is a dictionary. */
export function dictEntry(o: Operand | null, key: string): Operand | undefined {
  return o && typeof o === 'object' && 'kind' in o && o.kind === 'dict' ? o.entries[key] : undefined
}

export const isName = (o: Operand | undefined, name?: string): boolean =>
  !!o && typeof o === 'object' && 'kind' in o && o.kind === 'name' && (name === undefined || o.name === name)

/**
 * The operation indices to delete so that whole sections go, with every
 * operation inside them. q/Q pairs stay balanced because sections are.
 */
export function indicesOf(sections: readonly MarkedSection[]): Set<number> {
  const out = new Set<number>()
  for (const s of sections) for (let k = s.begin; k <= s.end; k++) out.add(k)
  return out
}
