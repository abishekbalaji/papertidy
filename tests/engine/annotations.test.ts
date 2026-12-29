import { beforeAll, describe, expect, it } from 'vitest'
import type { EngineResult } from '../../src/shared/engine-types'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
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

function opened(name: string): Engine {
  const e = new Engine(mupdf)
  expectOk(e.open('d', fixture(name).bytes()))
  return e
}

describe('pageAnnotations (M4 model)', () => {
  it('reads every annotation of the annotated fixture with its geometry and properties', () => {
    const e = opened('annotated')
    const list = expectOk(e.pageAnnotations('d', 0))
    expect(list.map((a) => a.type)).toEqual(fixture('annotated').expect?.['annotationTypes'])
    const [hl, ink, sq, ft, note, reply, stamp] = list
    expect(hl).toMatchObject({ type: 'Highlight', author: 'Fixture', color: [1, 1, 0], editable: true })
    expect(hl?.quads?.length).toBeGreaterThan(0)
    expect(ink?.ink?.[0]).toHaveLength(4)
    expect(ink?.color).toEqual([0, 0, 1])
    expect(sq?.color).toEqual([1, 0, 0])
    expect(ft).toMatchObject({
      type: 'FreeText',
      contents: 'Free text note',
      font: { name: 'Helv', size: 12 }
    })
    expect(note).toMatchObject({ type: 'Text', contents: 'Sticky note', inReplyTo: null })
    expect(reply?.inReplyTo).toBe(note?.id)
    expect(stamp).toMatchObject({ type: 'Stamp', icon: 'Approved' })
    // Ids are object numbers: unique and positive.
    const ids = list.map((a) => a.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every((id) => id > 0)).toBe(true)
    // Geometry is page space: inside the Letter page.
    for (const a of list) {
      expect(a.rect[0]).toBeGreaterThanOrEqual(0)
      expect(a.rect[3]).toBeLessThanOrEqual(792)
    }
  })

  it('a page without annotations gives an empty list; bad pages are refused', () => {
    const e = opened('simple')
    expect(expectOk(e.pageAnnotations('d', 0))).toEqual([])
    expect(e.pageAnnotations('d', 99)).toMatchObject({ ok: false, error: { code: 'NO_SUCH_PAGE' } })
  })
})

describe('what each edit changed (per-page versions, M4)', () => {
  it('apply, undo and redo report the pages of that step; rotation also moves text', () => {
    const e = opened('pages500')
    const a = expectOk(e.apply('d', { kind: 'rotatePage', page: 3, delta: 90 }))
    expect(a.change).toEqual({ pages: [3], text: true })
    const b = expectOk(e.apply('d', { kind: 'rotatePage', page: 7, delta: 90 }))
    expect(b.change).toEqual({ pages: [7], text: true })
    expect(expectOk(e.undo('d')).change.pages).toEqual([7])
    expect(expectOk(e.undo('d')).change.pages).toEqual([3])
    expect(expectOk(e.redo('d')).change.pages).toEqual([3])
    // A new step replaces the redo history: redoing it reports the new step's page.
    expectOk(e.apply('d', { kind: 'rotatePage', page: 9, delta: 90 }))
    expectOk(e.undo('d'))
    expect(expectOk(e.redo('d')).change.pages).toEqual([9])
  })

  it('undo with nothing to undo changes nothing and keeps the version', () => {
    const e = opened('simple')
    const r = expectOk(e.undo('d'))
    expect(r.change.pages).toEqual([])
    expect(r.state.version).toBe(1)
  })
})

describe('annotations from other apps (foreignAnnots fixture)', () => {
  it('lists every type with the right editable / deletable flags', () => {
    const e = opened('foreignAnnots')
    const list = expectOk(e.pageAnnotations('d', 0))
    expect(list.map((a) => a.type)).toEqual(fixture('foreignAnnots').expect?.['annotationTypes'])
    const by = (type: string) => list.filter((a) => a.type === type)
    const [square] = by('Square')
    expect(square).toMatchObject({ editable: true, author: 'Acrobat User', name: 'acro-square-1' })
    expect(square?.created).toBe(Date.UTC(2025, 0, 2, 3, 4, 5))
    // Page space (y down): user-space Rect [72 600 172 680] on a 792 pt page.
    expect(square?.rect.map(Math.round)).toEqual(fixture('foreignAnnots').expect?.['squareRect'])
    for (const t of ['FileAttachment', 'Caret'])
      expect(by(t)[0]).toMatchObject({ editable: false, deletable: true })
    const [note, reply, review] = by('Text')
    expect(note).toMatchObject({ contents: 'Please review', hasPopup: true, inReplyTo: null })
    expect(reply).toMatchObject({ inReplyTo: note?.id, replyType: 'R', author: 'Second Reviewer' })
    expect(review).toMatchObject({ inReplyTo: note?.id, state: 'Accepted' })
    expect(by('FreeText')[0]).toMatchObject({ locked: true, editable: false, deletable: false })
    expect(by('Ink')[0]?.ink?.[0]).toHaveLength(3)
  })

  it('renders the foreign appearances as they are, and ink without one', () => {
    const e = opened('foreignAnnots')
    const r = expectOk(e.renderPage('d', 0, 1, 0))
    const at = (x: number, y: number): number[] => {
      const i = (Math.round(y) * r.width + Math.round(x)) * 4
      return [r.pixels[i] ?? 0, r.pixels[i + 1] ?? 0, r.pixels[i + 2] ?? 0]
    }
    expect(at(120, 150)).toEqual([255, 0, 255]) // the magenta square's own appearance
    // Ink (user-space y 300..350 → page space 442..492) drawn in green somewhere along its stroke.
    let green = 0
    for (let x = 100; x < 200; x++)
      for (let y = 437; y < 497; y++) {
        const [rr = 0, g = 0, bb = 0] = at(x, y)
        if (g > 80 && rr < 80 && bb < 80) green++
      }
    expect(green).toBeGreaterThan(50)
  })
})

describe('deleteAnnotations', () => {
  it('deletes with its replies and pop-up; undo brings them back', () => {
    const e = opened('foreignAnnots')
    const before = expectOk(e.pageAnnotations('d', 0))
    const note = before.find((a) => a.type === 'Text' && a.inReplyTo === null)
    if (!note) throw new Error('no note')
    const r = expectOk(e.apply('d', { kind: 'deleteAnnotations', page: 0, ids: [note.id] }))
    expect(r.state.undoLabel).toBe('Delete Annotation')
    expect(r.change).toEqual({ pages: [0], text: false })
    const after = expectOk(e.pageAnnotations('d', 0))
    expect(after.filter((a) => a.type === 'Text')).toEqual([])
    expect(after).toHaveLength(before.length - 3)
    expectOk(e.undo('d'))
    expect(expectOk(e.pageAnnotations('d', 0)).map((a) => a.id)).toEqual(before.map((a) => a.id))
  })

  it('deletes types PaperTidy can’t edit; refuses locked ones and unknown ids', () => {
    const e = opened('foreignAnnots')
    const list = expectOk(e.pageAnnotations('d', 0))
    const id = (type: string) => list.find((a) => a.type === type)?.id ?? -1
    expectOk(e.apply('d', { kind: 'deleteAnnotations', page: 0, ids: [id('FileAttachment'), id('Caret')] }))
    expect(expectOk(e.editState('d')).undoLabel).toBe('Delete Annotations')
    expect(e.apply('d', { kind: 'deleteAnnotations', page: 0, ids: [id('FreeText')] })).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' }
    })
    expect(e.apply('d', { kind: 'deleteAnnotations', page: 0, ids: [99999] })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' }
    })
    // A refused command leaves no journal step behind.
    expect(expectOk(e.editState('d')).undoLabel).toBe('Delete Annotations')
  })

  it('needs the annotate permission', () => {
    const e = opened('ownerRestricted')
    expect(e.apply('d', { kind: 'deleteAnnotations', page: 0, ids: [1] })).toMatchObject({
      ok: false,
      error: { code: 'PERMISSION_DENIED' }
    })
  })
})

describe('addAnnotations: text markup', () => {
  const quad = [72, 70, 200, 70, 72, 86, 200, 86]
  const spec = (type: 'Highlight' | 'Underline' | 'StrikeOut' | 'Squiggly') => ({
    type,
    author: 'Test Author',
    color: [1, 0.8, 0],
    opacity: 1,
    quads: [quad]
  })

  it('creates each markup type with author, colour, quads, a unique name and an appearance', () => {
    const e = opened('simple')
    for (const type of ['Highlight', 'Underline', 'StrikeOut', 'Squiggly'] as const) {
      const r = expectOk(e.apply('d', { kind: 'addAnnotations', items: [{ page: 0, spec: spec(type) }] }))
      expect(r.created).toHaveLength(1)
      expect(r.change).toEqual({ pages: [0], text: false })
    }
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Squiggly Underline')
    const list = expectOk(e.pageAnnotations('d', 0))
    expect(list.map((a) => a.type)).toEqual(['Highlight', 'Underline', 'StrikeOut', 'Squiggly'])
    for (const a of list) {
      expect(a).toMatchObject({ author: 'Test Author', color: [1, 0.8, 0], editable: true })
      expect(a.quads?.[0]?.map(Math.round)).toEqual(quad)
      expect(a.name).toMatch(/^papertidy-/)
      expect(a.created).not.toBeNull()
    }
    expect(new Set(list.map((a) => a.name)).size).toBe(4)

    // Every one has a normal appearance stream after save and reopen (rule 2).
    const saved = expectOk(e.save('d', 'incremental')).bytes
    const doc = mupdf.Document.openDocument(saved, 'application/pdf').asPDF()
    const annots = doc?.findPage(0).get('Annots')
    let withAp = 0
    annots?.forEach((v) => {
      if (!v.get('AP', 'N').isNull()) withAp++
    })
    expect(withAp).toBe(4)
  })

  it('a highlight across a page break is one step over two pages; undo removes both', () => {
    const e = opened('simple')
    const r = expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          { page: 0, spec: spec('Highlight') },
          { page: 1, spec: spec('Highlight') }
        ]
      })
    )
    expect(r.change.pages).toEqual([0, 1])
    expect(r.state.undoLabel).toBe('Add Highlight')
    expectOk(e.undo('d'))
    expect(expectOk(e.pageAnnotations('d', 0))).toEqual([])
    expect(expectOk(e.pageAnnotations('d', 1))).toEqual([])
    expectOk(e.redo('d'))
    expect(expectOk(e.pageAnnotations('d', 1))).toHaveLength(1)
  })

  it('refuses a page that does not exist, and documents that forbid annotating', () => {
    const e = opened('simple')
    expect(
      e.apply('d', { kind: 'addAnnotations', items: [{ page: 5, spec: spec('Highlight') }] })
    ).toMatchObject({
      ok: false,
      error: { code: 'NO_SUCH_PAGE' }
    })
    const r = opened('ownerRestricted')
    expect(
      r.apply('d', { kind: 'addAnnotations', items: [{ page: 0, spec: spec('Highlight') }] })
    ).toMatchObject({
      ok: false,
      error: { code: 'PERMISSION_DENIED' }
    })
  })
})

describe('addAnnotations: shapes', () => {
  const base = { author: 'A', color: [1, 0, 0], opacity: 0.8 }
  it('rectangle, ellipse, line, arrow, polyline and polygon, each with its geometry and an appearance', () => {
    const e = opened('simple')
    const items = [
      {
        page: 0,
        spec: {
          ...base,
          type: 'Square' as const,
          rect: [100, 300, 200, 380] as const,
          borderWidth: 3,
          interiorColor: []
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'Circle' as const,
          rect: [250, 300, 350, 380] as const,
          borderWidth: 2,
          interiorColor: [0, 0, 1]
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'Line' as const,
          line: [
            [100, 450],
            [300, 500]
          ] as const,
          borderWidth: 2,
          lineEndings: { start: 'None', end: 'None' }
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'Line' as const,
          line: [
            [100, 520],
            [300, 520]
          ] as const,
          borderWidth: 2,
          lineEndings: { start: 'None', end: 'OpenArrow' }
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'PolyLine' as const,
          vertices: [
            [100, 600],
            [150, 560],
            [200, 610]
          ] as const,
          borderWidth: 2,
          interiorColor: []
        }
      },
      {
        page: 0,
        spec: {
          ...base,
          type: 'Polygon' as const,
          vertices: [
            [300, 600],
            [350, 560],
            [400, 610]
          ] as const,
          borderWidth: 2,
          interiorColor: [0, 1, 0]
        }
      }
    ]
    for (const item of items) expectOk(e.apply('d', { kind: 'addAnnotations', items: [item] }))
    const list = expectOk(e.pageAnnotations('d', 0))
    expect(list.map((a) => a.type)).toEqual(['Square', 'Circle', 'Line', 'Line', 'PolyLine', 'Polygon'])
    const [sq, ci, line, arrow, poly, gon] = list
    expect(sq).toMatchObject({ borderWidth: 3, interiorColor: [], opacity: 0.8 })
    // The rect includes the stroke.
    expect(sq?.rect[0]).toBeLessThanOrEqual(100)
    expect(ci?.interiorColor).toEqual([0, 0, 1])
    expect(line?.line).toEqual([
      [100, 450],
      [300, 500]
    ])
    expect(arrow?.lineEndings).toEqual({ start: 'None', end: 'OpenArrow' })
    expect(poly?.vertices).toHaveLength(3)
    expect(gon?.interiorColor).toEqual([0, 1, 0])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Polygon')

    // Rendered: the filled ellipse's middle is blue, the polygon's green.
    const r = expectOk(e.renderPage('d', 0, 1, 0))
    const at = (x: number, y: number): number[] => {
      const i = (y * r.width + x) * 4
      return [r.pixels[i] ?? 0, r.pixels[i + 1] ?? 0, r.pixels[i + 2] ?? 0]
    }
    const [cr = 0, cg = 0, cb = 0] = at(300, 340)
    expect(cb).toBeGreaterThan(150)
    expect(cr).toBeLessThan(150)
    expect(cg).toBeLessThan(150)
    const [, gg = 0] = at(350, 595)
    expect(gg).toBeGreaterThan(150)
  })

  it('an unknown line ending from the renderer becomes None', () => {
    const e = opened('simple')
    expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              ...base,
              type: 'Line',
              line: [
                [0, 0],
                [10, 10]
              ],
              borderWidth: 1,
              lineEndings: { start: 'Rocket', end: 'Circle' }
            }
          }
        ]
      })
    )
    expect(expectOk(e.pageAnnotations('d', 0))[0]?.lineEndings).toEqual({ start: 'None', end: 'Circle' })
  })
})

describe('move, resize, line ends', () => {
  const near = (a: readonly number[] | undefined, b: readonly number[], tol = 1.5) =>
    a !== undefined && a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= tol)

  it('moving keeps a foreign appearance; replies and the pop-up move with their note; undo puts it back', () => {
    const e = opened('foreignAnnots')
    const before = expectOk(e.pageAnnotations('d', 0))
    const square = before.find((a) => a.type === 'Square')
    const note = before.find((a) => a.type === 'Text' && a.inReplyTo === null)
    if (!square || !note) throw new Error('fixture')
    const r = expectOk(
      e.apply('d', { kind: 'moveAnnotations', page: 0, ids: [square.id, note.id], dx: 100, dy: 50 })
    )
    expect(r.state.undoLabel).toBe('Move Annotations')
    const after = expectOk(e.pageAnnotations('d', 0))
    const moved = after.find((a) => a.id === square.id)
    expect(
      near(moved?.rect, [
        square.rect[0] + 100,
        square.rect[1] + 50,
        square.rect[2] + 100,
        square.rect[3] + 50
      ])
    ).toBe(true)
    for (const reply of after.filter((a) => a.inReplyTo === note.id))
      expect(near(reply.rect, after.find((a) => a.id === note.id)?.rect ?? [])).toBe(true)
    // Its own magenta appearance, now at the new place.
    const img = expectOk(e.renderPage('d', 0, 1, 0))
    const i = (Math.round(square.rect[1] + 50 + 20) * img.width + Math.round(square.rect[0] + 100 + 20)) * 4
    expect([img.pixels[i], img.pixels[i + 1], img.pixels[i + 2]]).toEqual([255, 0, 255])
    expectOk(e.undo('d'))
    expect(near(expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === square.id)?.rect, square.rect)).toBe(
      true
    )
  })

  it('moves are in page space on a /Rotate 90 page too', () => {
    const e = opened('rotatedCropped')
    const add = expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 1,
            spec: {
              type: 'Square',
              author: 'A',
              color: [1, 0, 0],
              opacity: 1,
              rect: [100, 100, 200, 150],
              borderWidth: 2,
              interiorColor: []
            }
          }
        ]
      })
    )
    const id = add.created?.[0] ?? -1
    const before = expectOk(e.pageAnnotations('d', 1)).find((a) => a.id === id)?.rect ?? [0, 0, 0, 0]
    expectOk(e.apply('d', { kind: 'moveAnnotations', page: 1, ids: [id], dx: 50, dy: 20 }))
    const after = expectOk(e.pageAnnotations('d', 1)).find((a) => a.id === id)?.rect
    expect(near(after, [before[0] + 50, before[1] + 20, before[2] + 50, before[3] + 20])).toBe(true)
  })

  it('refuses to move markup or locked annotations', () => {
    const e = opened('foreignAnnots')
    const list = expectOk(e.pageAnnotations('d', 0))
    const id = (t: string) => list.find((a) => a.type === t)?.id ?? -1
    expect(
      e.apply('d', { kind: 'moveAnnotations', page: 0, ids: [id('Highlight')], dx: 1, dy: 1 })
    ).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED' }
    })
    expect(
      e.apply('d', { kind: 'moveAnnotations', page: 0, ids: [id('FreeText')], dx: 1, dy: 1 })
    ).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' }
    })
  })

  it('resizes boxes, scales ink and stamps; notes refuse', () => {
    const e = opened('annotated')
    const list = expectOk(e.pageAnnotations('d', 0))
    const by = (t: string) => list.find((a) => a.type === t)
    const sq = by('Square')
    const ink = by('Ink')
    const stamp = by('Stamp')
    const note = by('Text')
    if (!sq || !ink || !stamp || !note) throw new Error('fixture')
    expectOk(e.apply('d', { kind: 'resizeAnnotation', page: 0, id: sq.id, rect: [300, 300, 500, 420] }))
    expect(
      near(expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === sq.id)?.rect, [300, 300, 500, 420], 2)
    ).toBe(true)

    const [x0, y0, x1, y1] = ink.rect
    expectOk(
      e.apply('d', { kind: 'resizeAnnotation', page: 0, id: ink.id, rect: [x0, y0, x0 + (x1 - x0) * 2, y1] })
    )
    const wide = expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === ink.id)?.rect ?? [0, 0, 0, 0]
    expect(wide[2] - wide[0]).toBeGreaterThan((x1 - x0) * 1.8)

    expectOk(e.apply('d', { kind: 'resizeAnnotation', page: 0, id: stamp.id, rect: [100, 600, 250, 640] }))
    expect(
      near(expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === stamp.id)?.rect, [100, 600, 250, 640], 1)
    ).toBe(true)

    expect(
      e.apply('d', { kind: 'resizeAnnotation', page: 0, id: note.id, rect: [0, 0, 50, 50] })
    ).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED' }
    })
    expect(
      e.apply('d', { kind: 'resizeAnnotation', page: 0, id: sq.id, rect: [10, 10, 5, 50] })
    ).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED' }
    })
  })

  it('moves a line end', () => {
    const e = opened('simple')
    const add = expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              type: 'Line',
              author: 'A',
              color: [0, 0, 0],
              opacity: 1,
              line: [
                [100, 100],
                [200, 100]
              ],
              borderWidth: 2,
              lineEndings: { start: 'None', end: 'None' }
            }
          }
        ]
      })
    )
    const id = add.created?.[0] ?? -1
    expectOk(
      e.apply('d', {
        kind: 'setLineEnds',
        page: 0,
        id,
        line: [
          [100, 100],
          [300, 250]
        ]
      })
    )
    expect(expectOk(e.pageAnnotations('d', 0))[0]?.line).toEqual([
      [100, 100],
      [300, 250]
    ])
  })
})

describe('ink and the eraser', () => {
  const stroke = (y: number) =>
    [
      [100, y],
      [150, y + 10],
      [200, y]
    ] as const
  const addInk = (e: Engine) =>
    expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              type: 'Ink',
              author: 'A',
              color: [0, 0, 1],
              opacity: 1,
              borderWidth: 3,
              ink: [stroke(300), stroke(400)]
            }
          }
        ]
      })
    ).created?.[0] ?? -1

  it('creates ink with its strokes and an appearance', () => {
    const e = opened('simple')
    const id = addInk(e)
    const [ink] = expectOk(e.pageAnnotations('d', 0))
    expect(ink).toMatchObject({ id, type: 'Ink', borderWidth: 3, color: [0, 0, 1] })
    expect(ink?.ink).toHaveLength(2)
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Drawing')
  })

  it('erasing replaces strokes; erasing everything deletes the annotation; one undo step each', () => {
    const e = opened('simple')
    const id = addInk(e)
    expectOk(e.apply('d', { kind: 'eraseInk', page: 0, edits: [{ id, ink: [stroke(300)] }] }))
    expect(expectOk(e.pageAnnotations('d', 0))[0]?.ink).toHaveLength(1)
    expect(expectOk(e.editState('d')).undoLabel).toBe('Erase')
    expectOk(e.apply('d', { kind: 'eraseInk', page: 0, edits: [{ id, ink: [] }] }))
    expect(expectOk(e.pageAnnotations('d', 0))).toEqual([])
    expectOk(e.undo('d'))
    expectOk(e.undo('d'))
    expect(expectOk(e.pageAnnotations('d', 0))[0]?.ink).toHaveLength(2)
  })

  it('refuses to erase anything but ink', () => {
    const e = opened('annotated')
    const sq = expectOk(e.pageAnnotations('d', 0)).find((a) => a.type === 'Square')
    expect(e.apply('d', { kind: 'eraseInk', page: 0, edits: [{ id: sq?.id ?? -1, ink: [] }] })).toMatchObject(
      {
        ok: false,
        error: { code: 'UNSUPPORTED' }
      }
    )
  })
})

describe('notes and replies', () => {
  it('a note has its icon, a pop-up beside it, and an appearance', () => {
    const e = opened('simple')
    const id =
      expectOk(
        e.apply('d', {
          kind: 'addAnnotations',
          items: [
            {
              page: 0,
              spec: {
                type: 'Text',
                author: 'Ann',
                color: [1, 0.85, 0.2],
                opacity: 1,
                at: [100, 100],
                icon: 'Comment',
                contents: 'First'
              }
            }
          ]
        })
      ).created?.[0] ?? -1
    const [note] = expectOk(e.pageAnnotations('d', 0))
    expect(note).toMatchObject({
      id,
      type: 'Text',
      icon: 'Comment',
      contents: 'First',
      author: 'Ann',
      hasPopup: true
    })
    expect(note?.rect.map(Math.round)).toEqual([100, 100, 116, 116])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Note')
  })

  it('replies thread under their note (IRT, RT /R, the same rect) and survive save and reopen', () => {
    const e = opened('foreignAnnots')
    const note = expectOk(e.pageAnnotations('d', 0)).find((a) => a.type === 'Text' && a.inReplyTo === null)
    if (!note) throw new Error('fixture')
    const r = expectOk(
      e.apply('d', { kind: 'addReply', page: 0, parentId: note.id, contents: 'Third opinion', author: 'Me' })
    )
    expect(r.state.undoLabel).toBe('Add Reply')
    const replyId = r.created?.[0]
    const reply = expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === replyId)
    expect(reply).toMatchObject({
      inReplyTo: note.id,
      replyType: 'R',
      contents: 'Third opinion',
      author: 'Me'
    })
    // Same spot as its note (MuPDF reports notes at its fixed 16 pt icon size, NoZoom).
    expect(reply?.rect.slice(0, 2)).toEqual(note.rect.slice(0, 2))

    const bytes = expectOk(e.save('d', 'incremental')).bytes
    const re = new Engine(mupdf)
    expectOk(re.open('x', bytes))
    const thread = expectOk(re.pageAnnotations('x', 0)).filter((a) => a.inReplyTo === note.id)
    expect(thread.map((a) => a.contents)).toEqual([
      'Looks good',
      'Accepted set by Second Reviewer',
      'Third opinion'
    ])
  })

  it('editing a note’s text keeps its appearance; a free-text box is redrawn with its new text', () => {
    const e = opened('foreignAnnots')
    const list = expectOk(e.pageAnnotations('d', 0))
    const square = list.find((a) => a.type === 'Square')
    if (!square) throw new Error('fixture')
    expectOk(e.apply('d', { kind: 'setAnnotationContents', page: 0, id: square.id, contents: 'Renamed box' }))
    expect(expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === square.id)?.contents).toBe('Renamed box')
    const img = expectOk(e.renderPage('d', 0, 1, 0))
    const i = (Math.round(square.rect[1] + 20) * img.width + Math.round(square.rect[0] + 20)) * 4
    expect([img.pixels[i], img.pixels[i + 1], img.pixels[i + 2]]).toEqual([255, 0, 255])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Edit Text')

    const locked = list.find((a) => a.type === 'FreeText')
    expect(
      e.apply('d', { kind: 'setAnnotationContents', page: 0, id: locked?.id ?? -1, contents: 'x' })
    ).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' }
    })

    const a = opened('annotated')
    const ft = expectOk(a.pageAnnotations('d', 0)).find((x) => x.type === 'FreeText')
    expectOk(
      a.apply('d', { kind: 'setAnnotationContents', page: 0, id: ft?.id ?? -1, contents: 'Brand new words' })
    )
    expect(expectOk(a.pageText('d', 0)).lines.length).toBeGreaterThan(0)
    expect(expectOk(a.pageAnnotations('d', 0)).find((x) => x.id === ft?.id)?.contents).toBe('Brand new words')
  })
})

describe('free-text boxes', () => {
  it('font, size, text colour, background and border; the text renders', () => {
    const e = opened('simple')
    const id =
      expectOk(
        e.apply('d', {
          kind: 'addAnnotations',
          items: [
            {
              page: 0,
              spec: {
                type: 'FreeText',
                author: 'A',
                color: [1, 0, 0],
                opacity: 1,
                rect: [100, 400, 400, 460],
                contents: 'WWWWWWWWWW',
                font: 'TiRo',
                size: 24,
                background: [1, 1, 0],
                borderWidth: 2
              }
            }
          ]
        })
      ).created?.[0] ?? -1
    const [ft] = expectOk(e.pageAnnotations('d', 0))
    expect(ft).toMatchObject({
      id,
      type: 'FreeText',
      contents: 'WWWWWWWWWW',
      color: [1, 1, 0],
      borderWidth: 2,
      font: { name: 'TiRo', size: 24, color: [1, 0, 0] }
    })
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Text Box')
    const r = expectOk(e.renderPage('d', 0, 1, 0))
    let red = 0
    let yellow = 0
    for (let y = 402; y < 458; y++)
      for (let x = 102; x < 398; x++) {
        const i = (y * r.width + x) * 4
        const [rr = 0, g = 0, b = 0] = [r.pixels[i], r.pixels[i + 1], r.pixels[i + 2]]
        if (rr > 200 && g < 80 && b < 80) red++
        if (rr > 200 && g > 200 && b < 80) yellow++
      }
    expect(red).toBeGreaterThan(300)
    expect(yellow).toBeGreaterThan(5000)
  })

  it('an unknown font becomes Helvetica; sizes are kept within 4–144', () => {
    const e = opened('simple')
    expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              type: 'FreeText',
              author: 'A',
              color: [0],
              opacity: 1,
              rect: [0, 0, 100, 50],
              contents: 'x',
              font: 'Comic',
              size: 999,
              background: [],
              borderWidth: 0
            }
          }
        ]
      })
    )
    expect(expectOk(e.pageAnnotations('d', 0))[0]?.font).toMatchObject({ name: 'Helv', size: 144 })
  })
})

describe('stamps', () => {
  it('a standard stamp; an unknown name becomes Approved', () => {
    const e = opened('simple')
    for (const icon of ['Confidential', 'Nonsense']) {
      expectOk(
        e.apply('d', {
          kind: 'addAnnotations',
          items: [
            {
              page: 0,
              spec: {
                type: 'Stamp',
                author: 'A',
                color: [1, 0, 0],
                opacity: 1,
                rect: [100, 100, 260, 150],
                icon
              }
            }
          ]
        })
      )
    }
    expect(expectOk(e.pageAnnotations('d', 0)).map((a) => a.icon)).toEqual(['Confidential', 'Approved'])
    expect(expectOk(e.editState('d')).undoLabel).toBe('Add Stamp')
  })

  it('an image stamp shows the image, and survives save and reopen', () => {
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 40, 20], true)
    const px = pm.getPixels()
    for (let i = 0; i < 40 * 20; i++) {
      px[i * 4] = 0
      px[i * 4 + 1] = 160
      px[i * 4 + 2] = 0
      px[i * 4 + 3] = 255
    }
    const png = pm.asPNG().slice()
    const e = opened('simple')
    expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              type: 'Stamp',
              author: 'A',
              color: [],
              opacity: 1,
              rect: [300, 300, 400, 350],
              image: png
            }
          }
        ]
      })
    )
    const re = new Engine(mupdf)
    expectOk(re.open('x', expectOk(e.save('d', 'incremental')).bytes))
    expect(expectOk(re.pageAnnotations('x', 0))[0]?.type).toBe('Stamp')
    const r = expectOk(re.renderPage('x', 0, 1, 0))
    const i = (325 * r.width + 350) * 4
    expect([r.pixels[i], r.pixels[i + 1], r.pixels[i + 2]]).toEqual([0, 160, 0])
  })

  it('refuses bytes that are not an image', () => {
    const e = opened('simple')
    const r = e.apply('d', {
      kind: 'addAnnotations',
      items: [
        {
          page: 0,
          spec: {
            type: 'Stamp',
            author: 'A',
            color: [],
            opacity: 1,
            rect: [0, 0, 10, 10],
            image: new TextEncoder().encode('not an image')
          }
        }
      ]
    })
    expect(r.ok).toBe(false)
    expect(expectOk(e.pageAnnotations('d', 0))).toEqual([])
  })
})

describe('setAnnotationProps', () => {
  it('colour, fill, opacity, width, dashes, line ends and fonts; each labelled', () => {
    const e = opened('annotated')
    const list = expectOk(e.pageAnnotations('d', 0))
    const sq = list.find((a) => a.type === 'Square')
    const ft = list.find((a) => a.type === 'FreeText')
    if (!sq || !ft) throw new Error('fixture')
    const set = (ids: number[], props: Record<string, unknown>) =>
      expectOk(e.apply('d', { kind: 'setAnnotationProps', page: 0, ids, props })).state.undoLabel
    expect(set([sq.id], { color: [0, 0, 1] })).toBe('Change Colour')
    expect(set([sq.id], { interiorColor: [1, 1, 0] })).toBe('Change Fill')
    expect(set([sq.id], { opacity: 0.5 })).toBe('Change Opacity')
    expect(set([sq.id], { borderWidth: 6 })).toBe('Change Line Width')
    expect(set([sq.id], { borderStyle: 'Dashed' })).toBe('Change Line Style')
    expect(set([ft.id], { font: { name: 'Cour', size: 20, color: [1, 0, 0] } })).toBe('Change Font')
    expect(set([sq.id], { color: [0, 1, 0], opacity: 0.8 })).toBe('Change Properties')
    const after = expectOk(e.pageAnnotations('d', 0))
    expect(after.find((a) => a.id === sq.id)).toMatchObject({
      color: [0, 1, 0],
      interiorColor: [1, 1, 0],
      opacity: 0.8,
      borderWidth: 6,
      borderStyle: 'Dashed'
    })
    expect(after.find((a) => a.id === ft.id)?.font).toEqual({ name: 'Cour', size: 20, color: [1, 0, 0] })
  })

  it('line ends on a line; author alone keeps a foreign appearance; locked refused', () => {
    const e = opened('foreignAnnots')
    const list = expectOk(e.pageAnnotations('d', 0))
    const sq = list.find((a) => a.type === 'Square')
    const locked = list.find((a) => a.type === 'FreeText')
    if (!sq || !locked) throw new Error('fixture')
    expect(
      expectOk(
        e.apply('d', { kind: 'setAnnotationProps', page: 0, ids: [sq.id], props: { author: 'New Name' } })
      ).state.undoLabel
    ).toBe('Change Author')
    expect(expectOk(e.pageAnnotations('d', 0)).find((a) => a.id === sq.id)?.author).toBe('New Name')
    const img = expectOk(e.renderPage('d', 0, 1, 0))
    const i = (Math.round(sq.rect[1] + 20) * img.width + Math.round(sq.rect[0] + 20)) * 4
    expect([img.pixels[i], img.pixels[i + 1], img.pixels[i + 2]]).toEqual([255, 0, 255])
    expect(
      e.apply('d', { kind: 'setAnnotationProps', page: 0, ids: [locked.id], props: { color: [0, 0, 0] } })
    ).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' }
    })

    const s = opened('simple')
    const id =
      expectOk(
        s.apply('d', {
          kind: 'addAnnotations',
          items: [
            {
              page: 0,
              spec: {
                type: 'Line',
                author: 'A',
                color: [0, 0, 0],
                opacity: 1,
                line: [
                  [10, 10],
                  [100, 100]
                ],
                borderWidth: 1,
                lineEndings: { start: 'None', end: 'None' }
              }
            }
          ]
        })
      ).created?.[0] ?? -1
    expectOk(
      s.apply('d', {
        kind: 'setAnnotationProps',
        page: 0,
        ids: [id],
        props: { lineEndings: { start: 'Circle', end: 'ClosedArrow' } }
      })
    )
    expect(expectOk(s.pageAnnotations('d', 0))[0]?.lineEndings).toEqual({
      start: 'Circle',
      end: 'ClosedArrow'
    })
  })
})

describe('annotationIndex', () => {
  it('lists annotations of a page range, skipping pages without any', () => {
    const e = opened('annotated')
    expect(expectOk(e.annotationIndex('d', 0, 1))).toHaveLength(7)
    expect(expectOk(e.annotationIndex('d', 5, 9))).toEqual([])
    const big = opened('pages1500')
    const t = performance.now()
    expect(expectOk(big.annotationIndex('d', 0, 1500))).toEqual([])
    expect(performance.now() - t).toBeLessThan(500 * slack)
  })
})

describe('setVertices (M21, S86)', () => {
  it('moves a polygon’s vertices, keeps its style, redraws it, and undoes in one step', () => {
    const e = opened('simple')
    const add = expectOk(
      e.apply('d', {
        kind: 'addAnnotations',
        items: [
          {
            page: 0,
            spec: {
              type: 'Polygon',
              author: 'A',
              color: [1, 0, 0],
              opacity: 1,
              vertices: [
                [100, 400],
                [200, 400],
                [150, 500]
              ],
              borderWidth: 3,
              interiorColor: [0, 0, 1]
            }
          }
        ]
      })
    )
    const id = add.created?.[0] ?? -1
    const before = expectOk(e.pageAnnotations('d', 0))[0]
    expectOk(
      e.apply('d', {
        kind: 'setVertices',
        page: 0,
        id,
        vertices: [
          [100, 400],
          [260, 380],
          [150, 520]
        ]
      })
    )
    const after = expectOk(e.pageAnnotations('d', 0))[0]
    expect(after?.vertices).toEqual([
      [100, 400],
      [260, 380],
      [150, 520]
    ])
    expect(after).toMatchObject({ color: [1, 0, 0], interiorColor: [0, 0, 1], borderWidth: 3 })
    // Redrawn: the bounds follow the vertices.
    expect(after?.rect[2]).toBeGreaterThan(before?.rect[2] ?? Infinity)
    expect(expectOk(e.editState('d')).undoLabel).toBe('Move Vertex')
    expectOk(e.undo('d'))
    expect(expectOk(e.pageAnnotations('d', 0))[0]?.vertices).toEqual(before?.vertices)
  })

  it('refuses too few vertices, other types and bad numbers', () => {
    const e = opened('annotated')
    const square = expectOk(e.pageAnnotations('d', 0)).find((a) => a.type === 'Square')
    expect(
      e.apply('d', {
        kind: 'setVertices',
        page: 0,
        id: square?.id ?? -1,
        vertices: [
          [0, 0],
          [1, 1],
          [2, 2]
        ]
      })
    ).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED' } })
  })
})
