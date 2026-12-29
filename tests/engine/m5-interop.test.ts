import { beforeAll, describe, expect, it } from 'vitest'
import { OUTPUT_OPTIONS, mergeDocuments } from '../../src/engine/pages/assemble'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

function expectOk<T>(r: EngineResult<T>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.code}: ${r.error.detail ?? ''}`)
  return r.value
}

/**
 * The files for the owner's interop check (Acrobat, Preview, Chrome), with
 * what each must show. m5-resized.pdf and m5-nup.pdf come from
 * tests/engine/resize.test.ts.
 */
describe('M5 interop', () => {
  it('m5-organized.pdf: reordered, deleted, duplicated, cropped, labelled', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('organizer').bytes()))
    // Organizer pages 1-6 → 6, 1, 2, 2, 4, 5 (page 3 deleted, page 2 twice), page 5 cropped.
    expectOk(e.apply('d', { kind: 'movePages', pages: [5], to: 0 }))
    expectOk(e.apply('d', { kind: 'deletePages', pages: [3] }))
    expectOk(e.apply('d', { kind: 'duplicatePages', pages: [2] }))
    const s = expectOk(e.pageSize('d', 4))
    expectOk(
      e.apply('d', { kind: 'cropPages', boxes: [{ page: 4, rect: [36, 36, s.width - 36, s.height / 2] }] })
    )
    expectOk(
      e.apply('d', {
        kind: 'setPageLabels',
        ranges: [
          { start: 0, style: 'none', prefix: 'Cover', first: 1 },
          { start: 1, style: 'r', prefix: '', first: 1 },
          { start: 3, style: 'D', prefix: 'A-', first: 1 }
        ]
      })
    )
    const bytes = expectOk(e.save('d', 'full')).bytes
    saveForInterop('m5-organized.pdf', bytes)

    const doc = new mupdf.PDFDocument(bytes)
    const names = Array.from({ length: doc.countPages() }, (_, i) => {
      const m = /Organizer page (\d+)/.exec(doc.loadPage(i).toStructuredText('').asText())
      return m?.[1] ?? '?'
    })
    expect(names).toEqual(['6', '1', '2', '2', '4', '5'])
    expect(Array.from({ length: 6 }, (_, i) => doc.loadPage(i).getLabel())).toEqual([
      'Cover',
      'i',
      'ii',
      'A-1',
      'A-2',
      'A-3'
    ])
    // Page 1's links: to 3 (deleted, gone), to 5 and to 4 (named): now pages 6 and 5.
    const links = doc
      .loadPage(1)
      .getLinks()
      .map((l) => names[doc.resolveLink(l)])
    expect(links.sort()).toEqual(['4', '5'])
    expect((doc.loadOutline() ?? []).map((i) => i.title)).toEqual(['Part A', 'Part B'])
  })

  it('m5-merged.pdf: two files with their bookmarks nested', () => {
    const r = mergeDocuments(
      [
        { name: 'organizer.pdf', bytes: fixture('organizer').bytes(), pages: [0, 1, 2, 3, 4, 5] },
        { name: 'outline.pdf', bytes: fixture('outline').bytes(), pages: [0, 1, 2, 3, 4, 5] }
      ],
      () => undefined
    )
    if (!r.ok) throw new Error(r.code)
    const bytes = r.doc.saveToBuffer(OUTPUT_OPTIONS).asUint8Array().slice()
    saveForInterop('m5-merged.pdf', bytes)
    const doc = new mupdf.PDFDocument(bytes)
    expect(doc.countPages()).toBe(12)
    expect((doc.loadOutline() ?? []).map((i) => [i.title, i.page])).toEqual([
      ['organizer', 0],
      ['outline', 6]
    ])
  })
})
