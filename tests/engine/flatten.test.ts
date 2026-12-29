import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { flattenAnnotations } from '../../src/engine/annotations/flatten'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { countInRect, renderRgb } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const open = (name: string): Mupdf.PDFDocument => {
  const d = mupdf.Document.openDocument(fixture(name).bytes(), 'application/pdf').asPDF()
  if (!d) throw new Error('not a PDF')
  return d
}
const reopen = (d: Mupdf.PDFDocument): Mupdf.PDFDocument => {
  const r = mupdf.Document.openDocument(
    d.saveToBuffer('garbage=1,compress').asUint8Array().slice(),
    'application/pdf'
  ).asPDF()
  if (!r) throw new Error('not a PDF')
  return r
}
const annotTypes = (d: Mupdf.PDFDocument, p = 0): string[] => {
  const out: string[] = []
  const arr = d.findPage(p).get('Annots')
  if (arr.isArray()) arr.forEach((v) => out.push(v.get('Subtype').asName()))
  return out
}

describe('flattenAnnotations', () => {
  it('all: annotations become page content (they still show), none are left, pop-ups too', () => {
    const d = open('foreignAnnots')
    const before = renderRgb(mupdf, d.loadPage(0))
    const n = flattenAnnotations(d, null)
    expect(n).toBe(7) // 9 annotations, 2 of them replies
    const r = reopen(d)
    expect(annotTypes(r)).toEqual([])
    // The magenta square is now part of the page contents.
    const contents = renderRgb(mupdf, r.loadPage(0), { annots: false })
    const magenta = (img: typeof before) =>
      countInRect(img, [72, 112, 172, 192], (rr, g, b) => rr > 200 && g < 60 && b > 200).hits
    expect(magenta(contents)).toBeGreaterThan(7000)
    expect(magenta(contents)).toBe(magenta(before))
  })

  it('selected: only those (and their replies and pop-ups) are flattened; others stay annotations', () => {
    const d = open('foreignAnnots')
    const arr = d.findPage(0).get('Annots')
    let note = -1
    let square = -1
    arr.forEach((v) => {
      const t = v.get('Subtype').asName()
      if (t === 'Text' && note < 0 && !v.get('IRT').isIndirect()) note = v.asIndirect()
      if (t === 'Square') square = v.asIndirect()
    })
    expect(flattenAnnotations(d, { page: 0, ids: [note] })).toBe(1)
    const r = reopen(d)
    // The note, its two replies and its pop-up are gone; everything else is still there.
    expect(annotTypes(r)).toEqual(['Square', 'Highlight', 'FileAttachment', 'Caret', 'FreeText', 'Ink'])
    expect(square).toBeGreaterThan(0)
  })

  it('leaves form fields alone', () => {
    const d = open('forms')
    const widgetsBefore = annotTypes(d).filter((t) => t === 'Widget').length
    flattenAnnotations(d, null)
    expect(annotTypes(reopen(d)).filter((t) => t === 'Widget').length).toBe(widgetsBefore)
    expect(widgetsBefore).toBeGreaterThan(0)
  })
})
