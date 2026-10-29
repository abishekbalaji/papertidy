import { describe, expect, it } from 'vitest'
import { changeList } from '../../../src/renderer/src/viewer/core/compare-changes'
import type { CompareResult } from '../../../src/shared/compare'

const LETTER = { width: 612, height: 792 }
const quad = (y: number): number[] => [72, y, 120, y, 72, y + 12, 120, y + 12]

const result: CompareResult = {
  old: { sizes: [LETTER, LETTER, LETTER] },
  new: { sizes: [LETTER, LETTER, { width: 595, height: 842 }] },
  rows: [
    { kind: 'pair', a: 0, b: 0, similarity: 1 },
    { kind: 'deleted', a: 1 },
    { kind: 'inserted', b: 1 },
    { kind: 'pair', a: 2, b: 2, similarity: 0.9 }
  ],
  text: [
    // Listed out of order: the list sorts by row, then by position.
    {
      kind: 'delete',
      oldText: 'gone',
      newText: '',
      old: [{ page: 2, quads: [quad(300)] }],
      new: [],
      oldAt: null,
      newAt: { page: 2, x: 72, y: 300, height: 12 }
    },
    {
      kind: 'replace',
      oldText: 'a fairly long sentence that will be shortened in the label',
      newText: 'b',
      old: [{ page: 0, quads: [quad(200)] }],
      new: [{ page: 0, quads: [quad(200)] }],
      oldAt: null,
      newAt: null
    },
    {
      kind: 'insert',
      oldText: '',
      newText: 'new',
      old: [],
      new: [{ page: 0, quads: [quad(100)] }],
      oldAt: { page: 0, x: 72, y: 100, height: 12 },
      newAt: null
    }
  ],
  visual: [
    { row: 0, cols: 2, rows: 2, cells: new Uint8Array([0, 200, 0, 0]), max: 200, sizeChanged: false },
    { row: 3, cols: 2, rows: 2, cells: new Uint8Array([0, 0, 0, 30]), max: 30, sizeChanged: true }
  ],
  textless: { old: 0, new: 0 }
}

describe('compare change list (M15)', () => {
  it('text view: page changes and text changes, by row then position', () => {
    const items = changeList(result, 'text', 127)
    expect(items.map((i) => [i.row, i.kind, i.label])).toEqual([
      [0, 'insert', 'Inserted “new”'],
      [0, 'replace', 'Replaced “a fairly long sentence…” with “b”'],
      [1, 'page-deleted', 'Old page 2 deleted'],
      [2, 'page-inserted', 'New page 2 inserted'],
      [3, 'delete', 'Deleted “gone”']
    ])
    // A deletion scrolls to its old words.
    expect(items[4]?.side).toBe('old')
    expect(items[4]?.text).toBe(0)
  })

  it('visual view: one entry per page over the threshold, and size changes', () => {
    expect(changeList(result, 'visual', 127).map((i) => [i.row, i.kind, i.label])).toEqual([
      [0, 'visual', 'Page 1: 1 area looks different'],
      [1, 'page-deleted', 'Old page 2 deleted'],
      [2, 'page-inserted', 'New page 2 inserted'],
      [3, 'size', 'Page 3: size 612 × 792 pt → 595 × 842 pt']
    ])
    // More sensitive: the faint change on page 3 shows too.
    expect(changeList(result, 'visual', 10).filter((i) => i.kind === 'visual')).toHaveLength(2)
  })
})
