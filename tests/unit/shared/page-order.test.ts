import { describe, expect, it } from 'vitest'
import {
  deleteOrder,
  duplicateOrder,
  insertOrder,
  invertOrder,
  isPermutation,
  moveOrder,
  newIndexOf,
  removesPages
} from '../../../src/shared/pages/page-order'

describe('page orders (M5)', () => {
  it('move: pages keep document order and land before the target page', () => {
    expect(moveOrder(6, [4, 5], 0)).toEqual([4, 5, 0, 1, 2, 3])
    expect(moveOrder(6, [0], 6)).toEqual([1, 2, 3, 4, 5, 0])
    expect(moveOrder(6, [5, 0], 3)).toEqual([1, 2, 0, 5, 3, 4])
    // Dropping a page onto its own place changes nothing.
    expect(moveOrder(4, [1], 1)).toEqual([0, 1, 2, 3])
    expect(moveOrder(4, [1], 2)).toEqual([0, 1, 2, 3])
  })

  it('delete, duplicate, insert', () => {
    expect(deleteOrder(5, [1, 3])).toEqual([0, 2, 4])
    expect(duplicateOrder(3, [0, 2])).toEqual([0, -1, 1, 2, -1])
    expect(insertOrder(3, 1, 2)).toEqual([0, -1, -1, 1, 2])
    expect(insertOrder(2, 2, 1)).toEqual([0, 1, -1])
  })

  it('inverting an order undoes it', () => {
    const apply = (pages: string[], order: number[]) => order.map((o) => (o >= 0 ? (pages[o] ?? '?') : 'new'))
    const pages = ['a', 'b', 'c', 'd', 'e']
    for (const order of [
      moveOrder(5, [3, 4], 1),
      deleteOrder(5, [0, 2]),
      insertOrder(5, 2, 2),
      duplicateOrder(5, [1])
    ]) {
      const after = apply(pages, order)
      const inv = invertOrder(order, pages.length)
      // Pages the operation removed come back as "new"; everything else is where it was.
      const back = apply(after, inv)
      back.forEach((p, i) => {
        expect(p === 'new' || p === pages[i]).toBe(true)
      })
      expect(back.filter((p) => p === 'new')).toHaveLength(
        pages.length - new Set(order.filter((o) => o >= 0)).size
      )
    }
  })

  it('helpers', () => {
    expect(newIndexOf([2, 0, 1], 0)).toBe(1)
    expect(newIndexOf([2, 1], 0)).toBe(-1)
    expect(removesPages([0, 2], 3)).toBe(true)
    expect(removesPages([0, -1, 1, 2], 3)).toBe(false)
    expect(isPermutation([2, 0, 1], 3)).toBe(true)
    expect(isPermutation([0, 0, 1], 3)).toBe(false)
  })
})
