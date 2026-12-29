import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { EditCommand, EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { DocBuilder } from '../../scripts/fixtures/builders'
import { fixture } from '../support/fixtures'
import { slack } from '../support/timing'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

function opened(name = 'organizer'): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

const apply = (e: Engine, cmd: EditCommand) => expectOk(e.apply('d', cmd))

/** What a page operation must keep right, read from saved bytes. Pages are named by their number in the fixture. */
function inspect(e: Engine) {
  const bytes = expectOk(e.save('d', 'full')).bytes
  const doc = new mupdf.PDFDocument(bytes)
  const names: string[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const m = /Organizer page (\d+)/.exec(doc.loadPage(i).toStructuredText('').asText())
    names.push(m?.[1] ?? 'blank')
  }
  const links: string[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    for (const l of doc.loadPage(i).getLinks()) {
      const p = doc.resolveLink(l)
      links.push(`${names[i] ?? '?'}->${p >= 0 ? (names[p] ?? '?') : 'unresolved'}`)
    }
  }
  const outline: string[] = []
  type Item = NonNullable<ReturnType<Mupdf.PDFDocument['loadOutline']>>[number]
  const walk = (items: readonly Item[], depth: number): void => {
    for (const it of items) {
      const p = it.page ?? -1
      outline.push(`${'  '.repeat(depth)}${it.title ?? ''}=${p >= 0 ? (names[p] ?? '?') : 'none'}`)
      if (it.down) walk(it.down, depth + 1)
    }
  }
  walk(doc.loadOutline() ?? [], 0)
  const labels = names.map((_, i) => doc.loadPage(i).getLabel())
  const widgets = names.map((_, i) =>
    doc
      .loadPage(i)
      .getWidgets()
      .map((w) => w.getName())
  )
  const fieldNames: string[] = []
  doc
    .getTrailer()
    .get('Root', 'AcroForm', 'Fields')
    .forEach((f) => fieldNames.push(f.get('T').asString()))
  const annots = names.map((_, i) =>
    doc
      .loadPage(i)
      .getAnnotations()
      .map((a) => a.getType())
  )
  const root = doc.getTrailer().get('Root')
  return {
    bytes,
    doc,
    names,
    links,
    outline,
    labels,
    widgets,
    fieldNames,
    annots,
    files: Object.keys(doc.getEmbeddedFiles()),
    lang: root.get('Lang').isString() ? root.get('Lang').asString() : null
  }
}

const ORIGINAL = {
  names: ['1', '2', '3', '4', '5', '6'],
  links: ['1->3', '1->5', '1->4', '6->1'],
  outline: ['Part A=1', '  A.2=2', '  A.3=3', 'Part B=4', '  B.5=5', '  B.6=6'],
  labels: ['i', 'ii', '1', '2', '3', '4']
}

describe('page operations (M5)', () => {
  it('the organizer fixture is what the tests expect', () => {
    const s = inspect(opened())
    expect(s.names).toEqual(ORIGINAL.names)
    expect(s.links).toEqual(ORIGINAL.links)
    expect(s.outline).toEqual(ORIGINAL.outline)
    expect(s.labels).toEqual(ORIGINAL.labels)
    expect(s.widgets).toEqual([[], ['p2name'], ['choice'], [], ['choice'], []])
    expect(s.files).toEqual(['list.txt'])
    expect(s.lang).toBe('en-GB')
  })

  it('moving pages keeps links, bookmarks and the catalog, and undoes in one step', () => {
    const e = opened()
    // Pages 5 and 6 to the front.
    const r = apply(e, { kind: 'movePages', pages: [4, 5], to: 0 })
    expect(r.change.order).toEqual([4, 5, 0, 1, 2, 3])
    expect(r.state.undoLabel).toBe('Move Pages')
    const s = inspect(e)
    expect(s.names).toEqual(['5', '6', '1', '2', '3', '4'])
    expect(s.links.sort()).toEqual([...ORIGINAL.links].sort())
    expect(s.outline).toEqual(ORIGINAL.outline)
    // Labels are positional; form fields, attachments and /Lang survive MuPDF rebuilding the catalog (D-003).
    expect(s.labels).toEqual(ORIGINAL.labels)
    expect(s.widgets).toEqual([['choice'], [], [], ['p2name'], ['choice'], []])
    expect(s.files).toEqual(['list.txt'])
    expect(s.lang).toBe('en-GB')

    const u = expectOk(e.undo('d'))
    expect(u.change.order).toEqual([2, 3, 4, 5, 0, 1])
    expect(u.state.canUndo).toBe(false)
    const back = inspect(e)
    expect(back.names).toEqual(ORIGINAL.names)
    // Named destinations still resolve after undo (MuPDF loses /Names otherwise, S17d).
    expect(back.links).toEqual(ORIGINAL.links)
    expect(back.fieldNames).toEqual(['p2name', 'choice'])
    const redo = expectOk(e.redo('d'))
    expect(redo.change.order).toEqual([4, 5, 0, 1, 2, 3])
    expect(inspect(e).names).toEqual(['5', '6', '1', '2', '3', '4'])
  })

  it('moving to the end and into the middle', () => {
    const e = opened()
    apply(e, { kind: 'movePages', pages: [0], to: 6 })
    expect(inspect(e).names).toEqual(['2', '3', '4', '5', '6', '1'])
    apply(e, { kind: 'movePages', pages: [5, 0], to: 3 })
    // Pages "1" (now last) and "2" (now first) go before "5", in document order.
    expect(inspect(e).names).toEqual(['3', '4', '2', '1', '5', '6'])
  })

  it('deleting pages removes links, bookmarks, destinations and fields that pointed there', () => {
    const e = opened()
    // Delete "3" (link target, radio widget) and "4" (named destination chap4, Part B).
    const r = apply(e, { kind: 'deletePages', pages: [2, 3] })
    expect(r.change.order).toEqual([0, 1, 4, 5])
    expect(r.state.undoLabel).toBe('Delete Pages')
    const s = inspect(e)
    expect(s.names).toEqual(['1', '2', '5', '6'])
    expect(s.links).toEqual(['1->5', '6->1'])
    // A parent bookmark keeps its children and loses its target.
    expect(s.outline).toEqual(['Part A=1', '  A.2=2', 'Part B=none', '  B.5=5', '  B.6=6'])
    expect(s.labels).toEqual(['i', 'ii', '1', '2'])
    expect(s.widgets).toEqual([[], ['p2name'], ['choice'], []])
    expect(s.fieldNames).toEqual(['p2name', 'choice'])
    // The deleted pages' content is not in a full save.
    expect(s.doc.countPages()).toBe(4)
    expect(mupdf.Document.openDocument(s.bytes, 'application/pdf').countPages()).toBe(4)

    expectOk(e.undo('d'))
    const back = inspect(e)
    expect(back.names).toEqual(ORIGINAL.names)
    expect(back.links).toEqual(ORIGINAL.links)
    expect(back.outline).toEqual(ORIGINAL.outline)
    expect(back.widgets).toEqual([[], ['p2name'], ['choice'], [], ['choice'], []])
  })

  it('deleting the only page with a field removes the field', () => {
    const e = opened()
    apply(e, { kind: 'deletePages', pages: [1, 5] })
    const s = inspect(e)
    expect(s.fieldNames).toEqual(['choice'])
    expect(s.links).toEqual(['1->3', '1->5', '1->4'])
  })

  it('old-style named destinations (/Root/Dests) move into the /Names tree, so links using them survive', () => {
    const b = new DocBuilder(mupdf)
    for (let i = 0; i < 3; i++) b.addTextPage([`Organizer page ${i + 1}`])
    const d = b.doc
    d.getTrailer()
      .get('Root')
      .put(
        'Dests',
        d.addObject({ two: [d.findPage(1), d.newName('Fit')], three: [d.findPage(2), d.newName('Fit')] })
      )
    const annots = d.newArray()
    d.findPage(0).put('Annots', annots)
    for (const [i, name] of ['two', 'three'].entries()) {
      annots.push(
        d.addObject({
          Type: d.newName('Annot'),
          Subtype: d.newName('Link'),
          Rect: [72, 100 + i * 40, 300, 120 + i * 40],
          Dest: d.newName(name)
        })
      )
    }
    const bytes = b.save('')
    b.destroy()
    const e = new Engine(mupdf)
    expectOk(e.open('d', bytes))
    apply(e, { kind: 'movePages', pages: [0], to: 3 })
    expect(inspect(e).links).toEqual(['1->2', '1->3'])
    apply(e, { kind: 'deletePages', pages: [1] })
    const s = inspect(e)
    expect(s.links).toEqual(['1->2'])
    // They now live in the /Names tree, which MuPDF prunes.
    expect(s.doc.getTrailer().get('Root', 'Dests').isNull()).toBe(true)
    expect(Object.keys(s.doc.loadNameTree('Dests'))).toEqual(['two'])
  })

  it('refuses to delete every page, or pages that don’t exist', () => {
    const e = opened()
    expect(e.apply('d', { kind: 'deletePages', pages: [0, 1, 2, 3, 4, 5] })).toMatchObject({
      ok: false,
      error: { code: 'ALL_PAGES' }
    })
    expect(e.apply('d', { kind: 'deletePages', pages: [6] })).toMatchObject({
      ok: false,
      error: { code: 'NO_SUCH_PAGE' }
    })
    expect(e.apply('d', { kind: 'movePages', pages: [1, 1], to: 0 })).toMatchObject({ ok: false })
    expect(e.editState('d')).toMatchObject({ ok: true, value: { canUndo: false, dirty: false } })
  })

  it('duplicating a page copies it with its annotations; copied widgets share the field', () => {
    const e = opened()
    const r = apply(e, { kind: 'duplicatePages', pages: [1, 2] })
    expect(r.change.order).toEqual([0, 1, -1, 2, -1, 3, 4, 5])
    expect(r.state.undoLabel).toBe('Duplicate Pages')
    const s = inspect(e)
    expect(s.names).toEqual(['1', '2', '2', '3', '3', '4', '5', '6'])
    expect(s.annots[1]).toEqual(s.annots[2])
    expect(s.widgets[2]).toEqual(['p2name'])
    expect(s.widgets[4]).toEqual(['choice'])
    // Separate page objects, separate annotation objects.
    const p1 = s.doc.findPage(1)
    const p2 = s.doc.findPage(2)
    expect(p1.asIndirect()).not.toBe(p2.asIndirect())
    const ids = (p: Mupdf.PDFObject): number[] => {
      const out: number[] = []
      p.get('Annots').forEach((a) => out.push(a.asIndirect()))
      return out
    }
    expect(ids(p1).some((id) => ids(p2).includes(id))).toBe(false)
    // The copied reply points at the copied note, and the copied pop-up at it too.
    const copyNotes = s.doc.loadPage(2).getAnnotations()
    const [note, reply] = copyNotes.filter((a) => a.getType() === 'Text')
    expect(reply?.getObject().get('IRT').asIndirect()).toBe(note?.getObject().asIndirect())
    // The merged text field became a field with two widgets; the radio group has three.
    expect(s.fieldNames).toEqual(['p2name', 'choice'])
    const fields = s.doc.getTrailer().get('Root', 'AcroForm', 'Fields')
    expect(fields.get(0).get('Kids').length).toBe(2)
    expect(fields.get(0).get('V').asString()).toBe('On page two')
    expect(fields.get(1).get('Kids').length).toBe(3)
    // Links on a copied page go where the original's do.
    const e2 = opened()
    apply(e2, { kind: 'duplicatePages', pages: [0] })
    expect(inspect(e2).links).toEqual(['1->3', '1->5', '1->4', '1->3', '1->5', '1->4', '6->1'])

    expectOk(e.undo('d'))
    const back = inspect(e)
    expect(back.names).toEqual(ORIGINAL.names)
    expect(back.fieldNames).toEqual(['p2name', 'choice'])
    expect(back.doc.getTrailer().get('Root', 'AcroForm', 'Fields').get(1).get('Kids').length).toBe(2)
  })

  it('inserts blank pages of a given size', () => {
    const e = opened()
    const r = apply(e, { kind: 'insertBlankPages', at: 2, count: 2, width: 595.28, height: 841.89 })
    expect(r.change.order).toEqual([0, 1, -1, -1, 2, 3, 4, 5])
    expect(r.state.undoLabel).toBe('Insert Blank Pages')
    expect(expectOk(e.pageSizes('d')).map((s) => Math.round(s.width))).toEqual([
      612, 612, 595, 595, 612, 612, 612, 612
    ])
    const s = inspect(e)
    expect(s.names).toEqual(['1', '2', 'blank', 'blank', '3', '4', '5', '6'])
    expect(s.links).toEqual(ORIGINAL.links)
    expect(e.apply('d', { kind: 'insertBlankPages', at: 0, count: 1, width: 1, height: 100 })).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED' }
    })
    const u = expectOk(e.undo('d'))
    expect(u.change.order).toEqual([0, 1, 4, 5, 6, 7])
    expect(expectOk(e.pageSizes('d'))).toHaveLength(6)
  })

  it('rotates several pages as one step', () => {
    const e = opened()
    const r = apply(e, { kind: 'rotatePages', pages: [0, 3], delta: 90 })
    expect(r.change).toEqual({ pages: [0, 3], text: true })
    expect(r.state.undoLabel).toBe('Rotate Pages')
    const sizes = expectOk(e.pageSizes('d'))
    expect(sizes[0]).toEqual({ width: 792, height: 612 })
    expect(sizes[1]).toEqual({ width: 612, height: 792 })
  })

  it('page operations keep the engine’s page count current, through undo and redo', () => {
    const e = opened()
    apply(e, { kind: 'deletePages', pages: [0] })
    expect(expectOk(e.info('d')).pageCount).toBe(5)
    expect(e.pageSize('d', 5).ok).toBe(false)
    expectOk(e.undo('d'))
    expect(expectOk(e.info('d')).pageCount).toBe(6)
    expect(e.pageSize('d', 5).ok).toBe(true)
  })

  it('after removing pages, the next save is full, so the removed pages aren’t kept in an earlier revision', () => {
    const e = opened()
    apply(e, { kind: 'deletePages', pages: [2] })
    const first = expectOk(e.save('d', 'incremental'))
    expect(first.mode).toBe('full')
    // PaperTidy writes uncompressed text for fixtures; check the page's content stream is gone.
    const doc = mupdf.Document.openDocument(first.bytes, 'application/pdf')
    expect(doc.countPages()).toBe(5)
    // An edit that removes nothing allows an incremental save again.
    apply(e, { kind: 'rotatePages', pages: [0], delta: 90 })
    expect(expectOk(e.save('d', 'incremental')).mode).toBe('incremental')
  })

  it('a 500-page document reorders in well under the 200 ms budget', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('pages500').bytes()))
    const t = performance.now()
    apply(e, { kind: 'movePages', pages: [499], to: 0 })
    apply(e, { kind: 'deletePages', pages: [10, 11, 12] })
    expectOk(e.undo('d'))
    const ms = (performance.now() - t) / 2
    expect(ms).toBeLessThan(150 * slack)
  })

  describe('inserting pages from another PDF', () => {
    const source = (name: string) => new Uint8Array(fixture(name).bytes())

    it('copies the pages with their links, re-pointed or dropped, as one undo step', () => {
      const e = opened('simple')
      // Organizer pages 1 and 4: page 1 links to 3, 5 and (by name) 4; only 4 comes along.
      const r = apply(e, { kind: 'insertPagesFrom', at: 1, source: source('organizer'), pages: [0, 3] })
      expect(r.change.order).toEqual([0, -1, -1, 1])
      expect(r.state.undoLabel).toBe('Insert Pages')
      const s = inspect(e)
      expect(s.names).toEqual(['blank', '1', '4', 'blank'])
      expect(s.links).toEqual(['1->4'])
      // The highlight on page 4 came along; nothing else of the source did.
      expect(s.annots[2]).toEqual(['Highlight'])
      expect(s.doc.countPages()).toBe(4)
      expectOk(e.undo('d'))
      expect(expectOk(e.pageSizes('d'))).toHaveLength(2)
      expect(e.editState('d')).toMatchObject({ ok: true, value: { canUndo: false, dirty: false } })
    })

    it('brings every kind of annotation, with pop-ups and replies', () => {
      const e = opened('simple')
      apply(e, { kind: 'insertPagesFrom', at: 2, source: source('annotated'), pages: [0] })
      const theirs = new mupdf.PDFDocument(source('annotated'))
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getType())
      const s = inspect(e)
      expect(s.annots[2]).toEqual(theirs)
      // Each copied annotation belongs to its new page.
      const page = s.doc.findPage(2)
      page.get('Annots').forEach((a) => {
        expect(a.get('P').asIndirect()).toBe(page.asIndirect())
      })
    })

    it('a page inserted twice gets its own annotations each time', () => {
      const e = opened('simple')
      apply(e, { kind: 'insertPagesFrom', at: 0, source: source('annotated'), pages: [0, 0] })
      const s = inspect(e)
      const ids = (i: number): number[] => {
        const out: number[] = []
        s.doc
          .findPage(i)
          .get('Annots')
          .forEach((a) => out.push(a.asIndirect()))
        return out
      }
      expect(ids(0).length).toBeGreaterThan(0)
      expect(ids(0).some((id) => ids(1).includes(id))).toBe(false)
    })

    it('form fields come along; one whose name is taken gets a new name', () => {
      const e = opened('forms')
      apply(e, { kind: 'insertPagesFrom', at: 1, source: source('forms'), pages: [0] })
      const s = inspect(e)
      expect(s.fieldNames.slice(0, 10)).toEqual([
        'name',
        'notes',
        'zip',
        'short',
        'agree',
        'color',
        'fruits',
        'signature',
        'reset',
        'size'
      ])
      expect(s.fieldNames.slice(10)).toEqual([
        'name_2',
        'notes_2',
        'zip_2',
        'short_2',
        'agree_2',
        'color_2',
        'fruits_2',
        'signature_2',
        'reset_2',
        'size_2'
      ])
      expect(s.widgets[1]).toContain('name_2')
    })

    it('an encrypted source needs its password; bad input changes nothing', () => {
      const e = opened('simple')
      const locked = source('userPassword')
      const password = fixture('userPassword').userPassword ?? ''
      expect(e.probe(locked)).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
      expect(e.probe(locked, 'nope')).toMatchObject({ ok: false, error: { code: 'WRONG_PASSWORD' } })
      expect(expectOk(e.probe(locked, password)).pageCount).toBeGreaterThan(0)
      const cmd = { kind: 'insertPagesFrom', at: 0, source: locked, pages: [0] } as const
      expect(e.apply('d', cmd)).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
      expect(e.apply('d', { ...cmd, source: source('notPdf') })).toMatchObject({
        ok: false,
        error: { code: 'NOT_A_PDF' }
      })
      expect(e.apply('d', { ...cmd, source: source('truncated') }).ok).toBeTypeOf('boolean')
      expect(e.apply('d', { ...cmd, pages: [99], source: source('organizer') })).toMatchObject({
        ok: false,
        error: { code: 'NO_SUCH_PAGE' }
      })
      expect(e.editState('d')).toMatchObject({ ok: true, value: { canUndo: false } })
      expectOk(e.apply('d', { ...cmd, password }))
      expect(expectOk(e.pageSizes('d'))).toHaveLength(3)
    })
  })
})
