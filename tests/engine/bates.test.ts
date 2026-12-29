import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { addPageText, removeDecorations } from '../../src/engine/content/decorations'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { PageTextSpec } from '../../src/shared/document/decorations'
import { fixture } from '../support/fixtures'
import { saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  new Engine(mupdf)
})

const bates = (start: number): PageTextSpec => ({
  slots: { footerRight: '{bates}' },
  look: { font: { kind: 'standard', name: 'Helvetica-Bold' }, size: 9, color: [0, 0, 0] },
  margins: { top: 36, bottom: 24, left: 36, right: 36 },
  pages: null,
  startNumber: 1,
  replace: true,
  fileName: 'x.pdf',
  date: '',
  bates: { prefix: 'ACME', suffix: '', start, digits: 6 }
})

const text = (doc: InstanceType<MupdfModule['PDFDocument']>, p: number): string =>
  doc.loadPage(p).toStructuredText('').asText()

describe('Bates numbering (M8)', () => {
  it('numbers every page, and the next file carries on where the last stopped', () => {
    const first = new mupdf.PDFDocument(fixture('simple').bytes())
    const second = new mupdf.PDFDocument(fixture('rotatedCropped').bytes())
    const n1 = addPageText(first, 'Bates', bates(1), undefined)
    const n2 = addPageText(second, 'Bates', bates(1 + n1), undefined)
    expect([n1, n2]).toEqual([2, second.countPages()])
    expect(text(first, 0)).toContain('ACME000001')
    expect(text(first, 1)).toContain('ACME000002')
    expect(text(second, 0)).toContain('ACME000003')
    expect(text(second, second.countPages() - 1)).toContain(
      `ACME${String(2 + second.countPages()).padStart(6, '0')}`
    )
    expect(second.loadPage(1).search('ACME000004', null)).toHaveLength(1)
    saveForInterop('m8-bates-2.pdf', second.saveToBuffer('garbage,compress').asUint8Array().slice())
  })

  it('Bates numbers and headers are separate: removing one leaves the other', () => {
    const doc = new mupdf.PDFDocument(fixture('simple').bytes())
    addPageText(doc, 'Bates', bates(100), undefined)
    addPageText(doc, 'HeaderFooter', { ...bates(1), slots: { headerCenter: 'Draft {page}' } }, undefined)
    expect(removeDecorations(doc, 'Bates')).toBe(2)
    expect(text(doc, 0)).not.toContain('ACME000100')
    expect(text(doc, 0)).toContain('Draft 1')
  })
})
