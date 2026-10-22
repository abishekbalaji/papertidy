import type { Operand, Operation } from './parse'

/** A PDF matrix [a b c d e f]; points are row vectors (x' = a·x + c·y + e). */
export type Matrix = readonly [number, number, number, number, number, number]

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** `m` then `n`: the matrix that applies m first. */
export function concatMatrix(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5]
  ]
}

export function invertMatrix(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2]
  if (Math.abs(det) < 1e-12) return IDENTITY
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -(m[4] * a + m[5] * c), -(m[4] * b + m[5] * d)]
}

export function transformPoint(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/** The bounding box of the unit square under `m` (where an image is drawn). */
export function unitBox(m: Matrix): [number, number, number, number] {
  const pts = [
    transformPoint(m, 0, 0),
    transformPoint(m, 1, 0),
    transformPoint(m, 0, 1),
    transformPoint(m, 1, 1)
  ]
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

const asMatrix = (operands: readonly Operand[]): Matrix | null =>
  operands.length === 6 && operands.every((o) => typeof o === 'number')
    ? (operands as unknown as Matrix)
    : null

/** One marked-content level: its tag and properties (a name or an inline dictionary). */
export interface MarkedContent {
  readonly tag: string
  readonly properties: Operand | null
}

export interface OpState {
  /** The current transformation matrix before the operation (user space). */
  readonly ctm: Matrix
  /** How many q are open. */
  readonly depth: number
  /** Open marked-content sections, outermost first. */
  readonly marked: readonly MarkedContent[]
}

/**
 * Walks operations tracking the graphics state that matters for editing:
 * the CTM (q, Q, cm) and marked content (BMC, BDC, EMC). `visit` sees each
 * operation with the state in force before it. Unbalanced Q and EMC are
 * ignored, as viewers do.
 */
export function walkOperations(
  ops: readonly Operation[],
  visit: (op: Operation, index: number, state: OpState) => void,
  start: Matrix = IDENTITY
): void {
  let ctm = start
  const stack: Matrix[] = []
  const marked: MarkedContent[] = []
  ops.forEach((op, index) => {
    visit(op, index, { ctm, depth: stack.length, marked: [...marked] })
    switch (op.op) {
      case 'q':
        stack.push(ctm)
        break
      case 'Q':
        ctm = stack.pop() ?? ctm
        break
      case 'cm': {
        const m = asMatrix(op.operands)
        if (m) ctm = concatMatrix(m, ctm)
        break
      }
      case 'BMC':
      case 'BDC': {
        const tag = op.operands[0]
        marked.push({
          tag: tag && typeof tag === 'object' && 'kind' in tag && tag.kind === 'name' ? tag.name : '',
          properties: op.op === 'BDC' ? (op.operands[1] ?? null) : null
        })
        break
      }
      case 'EMC':
        marked.pop()
        break
    }
  })
}

/**
 * The matrix to `cm` just before an operation drawn with CTM `from` so that
 * it is drawn with `to` instead (cm pre-multiplies: X × from = to).
 */
export function retarget(from: Matrix, to: Matrix): Matrix {
  return concatMatrix(to, invertMatrix(from))
}
