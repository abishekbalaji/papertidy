import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { headingBookmarks } from '../../src/engine/structure/headings'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EditCommand, EngineResult, OutlineNode } from '../../src/shared/engine-types'
import { dropTarget, pathAfterMove } from '../../src/shared/document/structure'
import { saveForInterop } from '../spikes/helpers'
import { fixture } from '../support/fixtures'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

function opened(name: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

type Shape = string | [string, Shape[]]
const shape = (nodes: readonly OutlineNode[]): Shape[] =>
  nodes.map((n) => (n.children.length ? [n.title, shape(n.children)] : n.title))
const tree = (e: Engine): Shape[] => shape(expectOk(e.outline('d')))
const run = (e: Engine, cmd: EditCommand) => expectOk(e.apply('d', cmd))

/** The saved file's outline as MuPDF reads it fresh, with each item's /Count. */
function saved(e: Engine): { titles: Shape[]; counts: (number | null)[] } {
  const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
  try {
    const counts: (number | null)[] = []
    const walk = (o: ReturnType<typeof doc.getTrailer>): void => {
      for (let k = o.get('First'); k.isDictionary(); k = k.get('Next')) {
        counts.push(k.get('Count').isNumber() ? k.get('Count').asNumber() : null)
        walk(k)
      }
    }
    const root = doc.getTrailer().get('Root').get('Outlines')
    walk(root)
    counts.unshift(root.get('Count').isNumber() ? root.get('Count').asNumber() : null)
    const conv = (items: ReturnType<typeof doc.loadOutline>): Shape[] =>
      (items ?? []).map((i) => (i.down?.length ? [i.title ?? '', conv(i.down)] : (i.title ?? '')))
    return { titles: conv(doc.loadOutline()), counts }
  } finally {
    doc.destroy()
  }
}

describe('bookmark editing (M16)', () => {
  it('add, rename, move into and out of a parent, delete: each one undo step, styling kept', () => {
    const e = opened('outlineStyled')
    const start: Shape[] = ['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web']
    expect(tree(e)).toEqual(start)

    const r = run(e, {
      kind: 'addBookmark',
      parent: [1],
      index: 1,
      bookmark: { title: '  Between\nA.1 and A.2 ', dest: { page: 2, x: 72, y: 100 } }
    })
    expect(r.state.undoLabel).toBe('Add Bookmark')
    expect(r.change).toMatchObject({ pages: [], structure: true })
    expect(tree(e)).toEqual([
      'Intro',
      ['Chapter A', ['A.1', 'Between A.1 and A.2', 'A.2']],
      'Next page',
      'Web'
    ])
    // An XYZ destination on page 3 at the point (page space y 100 → user space 692).
    const added = expectOk(e.outline('d'))[1]?.children[1]
    expect(added?.target).toMatchObject({ kind: 'page', page: 2 })

    run(e, { kind: 'renameBookmark', path: [0], title: 'Introduction' })
    // Intro (styled) into Chapter A, last; then Web to the top.
    run(e, { kind: 'moveBookmark', from: [0], parent: [1], index: 3 })
    run(e, { kind: 'moveBookmark', from: [2], parent: [], index: 0 })
    expect(tree(e)).toEqual([
      'Web',
      ['Chapter A', ['A.1', 'Between A.1 and A.2', 'A.2', 'Introduction']],
      'Next page'
    ])
    const out = saved(e)
    expect(out.titles).toEqual(tree(e))
    // Chapter A was opened to show what went in: root 3 + 4 visible, Chapter A 4.
    expect(out.counts).toEqual([7, null, 4, null, null, null, null, null])
    const doc = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    const intro = doc.getTrailer().get('Root').get('Outlines').get('First').get('Next').get('Last')
    expect(intro.get('Title').asString()).toBe('Introduction')
    expect(intro.get('C').toString()).toBe('[1 0 0]')
    expect(intro.get('F').asNumber()).toBe(3)
    doc.destroy()
    saveForInterop('m16-bookmarks.pdf', expectOk(e.save('d', 'full')).bytes)

    run(e, { kind: 'deleteBookmarks', paths: [[1, 0], [2]] })
    expect(tree(e)).toEqual(['Web', ['Chapter A', ['Between A.1 and A.2', 'A.2', 'Introduction']]])
    // Undo all the way back.
    for (let i = 0; i < 5; i++) expectOk(e.undo('d'))
    expect(tree(e)).toEqual(start)
    expectOk(e.redo('d'))
    expect(tree(e)).toEqual([
      'Intro',
      ['Chapter A', ['A.1', 'Between A.1 and A.2', 'A.2']],
      'Next page',
      'Web'
    ])
  })

  it('refuses moves into itself, missing paths, empty titles and pages that don’t exist', () => {
    const e = opened('outlineStyled')
    const bad = (cmd: EditCommand): string => {
      const r = e.apply('d', cmd)
      return r.ok ? 'ok' : r.error.code
    }
    expect(bad({ kind: 'moveBookmark', from: [1], parent: [1, 0], index: 0 })).toBe('BAD_VALUE')
    expect(bad({ kind: 'moveBookmark', from: [9], parent: [], index: 0 })).toBe('NOT_FOUND')
    expect(bad({ kind: 'renameBookmark', path: [0], title: ' \n ' })).toBe('BAD_VALUE')
    expect(bad({ kind: 'deleteBookmarks', paths: [] })).toBe('NOT_FOUND')
    expect(
      bad({
        kind: 'addBookmark',
        parent: [],
        index: 0,
        bookmark: { title: 'x', dest: { page: 99, x: null, y: null } }
      })
    ).toBe('BAD_VALUE')
    expect(tree(e)).toEqual(['Intro', ['Chapter A', ['A.1', 'A.2']], 'Next page', 'Web'])
  })

  it('a document without bookmarks gets its first one', () => {
    const e = opened('simple')
    expect(tree(e)).toEqual([])
    run(e, {
      kind: 'addBookmark',
      parent: [],
      index: 0,
      bookmark: { title: 'Start', dest: { page: 0, x: null, y: 0 } }
    })
    expect(tree(e)).toEqual(['Start'])
    expect(saved(e)).toEqual({ titles: ['Start'], counts: [1, null] })
  })

  it('drop targets: before, after, inside; never into itself; index without the dragged item', () => {
    expect(dropTarget([0], [2], 'before', 0)).toEqual({ parent: [], index: 1 })
    expect(dropTarget([0], [2], 'after', 0)).toEqual({ parent: [], index: 2 })
    expect(dropTarget([3], [1], 'before', 0)).toEqual({ parent: [], index: 1 })
    expect(dropTarget([0], [1], 'inside', 2)).toEqual({ parent: [1], index: 2 })
    expect(dropTarget([1], [1, 0], 'before', 0)).toBeNull()
    expect(dropTarget([1], [1], 'inside', 0)).toBeNull()
    expect(dropTarget([2], [1], 'after', 0)).toBeNull()
    expect(dropTarget([1, 0], [1], 'inside', 2)).toEqual({ parent: [1], index: 1 })
  })

  it('the moved bookmark’s new path', () => {
    expect(pathAfterMove([0], [], 2)).toEqual([2])
    // Into a later sibling: that sibling moves up by one.
    expect(pathAfterMove([0], [1], 3)).toEqual([0, 3])
    expect(pathAfterMove([2], [1], 0)).toEqual([1, 0])
    expect(pathAfterMove([1, 0], [], 2)).toEqual([2])
    // Checked against the engine.
    const e = opened('outlineStyled')
    run(e, { kind: 'moveBookmark', from: [0], parent: [1], index: 2 })
    const at = pathAfterMove([0], [1], 2)
    expect(expectOk(e.outline('d'))[at[0] ?? -1]?.children[at[1] ?? -1]?.title).toBe('Intro')
  })
})

describe('bookmarks from headings (M16)', () => {
  const headings = (depth: 1 | 2 | 3, from = 0, to = 2) => {
    const doc = mupdf.Document.openDocument(fixture('exportStructure').bytes(), 'application/pdf')
    try {
      return headingBookmarks(doc, { from, to, depth })
    } finally {
      doc.destroy()
    }
  }

  it('nests headings by level, each pointing at its block; the title isn’t one', () => {
    const all = headings(3)
    expect(all.map((b) => [b.title, b.dest.page, (b.children ?? []).map((c) => c.title)])).toEqual([
      ['Introduction', 0, ['Details']],
      ['Two columns', 1, []]
    ])
    const intro = all[0]
    // "Introduction": 18 pt with its baseline at 700 (user space) → its block's top near y 75.
    expect(intro?.dest.y).toBeGreaterThan(65)
    expect(intro?.dest.y).toBeLessThan(95)
    expect(intro?.dest.x).toBeCloseTo(72, 0)
    expect(headings(1).map((b) => [b.title, b.children])).toEqual([
      ['Introduction', undefined],
      ['Two columns', undefined]
    ])
    // A page range: page 2 only.
    expect(headings(3, 1, 2).map((b) => b.title)).toEqual(['Two columns'])
  })

  it('replace or append, as one undo step', () => {
    const e = opened('exportStructure')
    const items = headings(3)
    run(e, { kind: 'setBookmarks', items, mode: 'replace' })
    expect(tree(e)).toEqual([['Introduction', ['Details']], 'Two columns'])
    saveForInterop('m16-headings.pdf', expectOk(e.save('d', 'full')).bytes)
    run(e, { kind: 'setBookmarks', items: items.slice(1), mode: 'append' })
    expect(tree(e)).toEqual([['Introduction', ['Details']], 'Two columns', 'Two columns'])
    run(e, { kind: 'setBookmarks', items, mode: 'replace' })
    expect(tree(e)).toEqual([['Introduction', ['Details']], 'Two columns'])
    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(tree(e)).toEqual([['Introduction', ['Details']], 'Two columns'])
    expectOk(e.undo('d'))
    expect(tree(e)).toEqual([])
    // Introduction is open (it has children); the saved /Count says so.
    expectOk(e.redo('d'))
    expect(saved(e).counts).toEqual([3, 1, null, null])
  })
})
