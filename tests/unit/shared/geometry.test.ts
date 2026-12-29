import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../../src/engine/engine'
import { loadMupdf } from '../../../src/engine/core/load-mupdf'
import {
  concat,
  invert,
  renderBox,
  rotateMatrix,
  scaleMatrix,
  transformPoint,
  transformRect,
  translateMatrix,
  viewMatrix,
  type Matrix,
  type Rect,
  type ViewRotation
} from '../../../src/shared/geometry'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
})

const close = (a: readonly number[], b: readonly number[]): void => {
  expect(a.length).toBe(b.length)
  a.forEach((v, i) => {
    expect(v).toBeCloseTo(b[i] ?? NaN, 6)
  })
}

describe('geometry matches MuPDF', () => {
  it('concat / rotate / scale / translate', () => {
    for (const deg of [0, 90, 180, 270, 33]) {
      close(rotateMatrix(deg), mupdf.Matrix.rotate(deg))
      const m: Matrix = concat(scaleMatrix(1.7, 0.6), concat(rotateMatrix(deg), translateMatrix(12, -40)))
      const mm = mupdf.Matrix.concat(
        mupdf.Matrix.scale(1.7, 0.6),
        mupdf.Matrix.concat(mupdf.Matrix.rotate(deg), mupdf.Matrix.translate(12, -40))
      )
      close(m, mm)
      close(invert(m), mupdf.Matrix.invert(mm))
    }
  })

  it('transformRect', () => {
    const r: Rect = [10, 20, 300, 400]
    for (const rot of [0, 90, 180, 270] as ViewRotation[]) {
      const m = viewMatrix(2.5, rot)
      close(transformRect(r, m), mupdf.Rect.transform([...r], [...m]))
    }
  })

  it('rotations by multiples of 90° are exact', () => {
    expect(rotateMatrix(90)).toEqual([0, 1, -1, 0, 0, 0])
    expect(renderBox([0, 0, 612, 792], 1, 90)).toEqual([-792, 0, 0, 612])
  })

  it('invert round-trips points', () => {
    const m = concat(viewMatrix(3, 270), translateMatrix(5, 7))
    const p = transformPoint(transformPoint([42, 17], m), invert(m))
    close(p, [42, 17])
  })

  it('renderBox matches the size of the engine render', () => {
    expect(renderBox([0, 0, 612, 792], 2, 0)).toEqual([0, 0, 1224, 1584])
    const [x0, y0, x1, y1] = renderBox([0, 0, 612, 792], 1.333, 180)
    expect([x1 - x0, y1 - y0]).toEqual([816, 1056])
  })
})
