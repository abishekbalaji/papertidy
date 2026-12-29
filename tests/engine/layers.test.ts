import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { LAYER_BLOCKS } from '../../scripts/fixtures/structure'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { readLayers, showLayer, withLayers } from '../../src/engine/structure/layers'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import type { EngineResult } from '../../src/shared/engine-types'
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

const openPdf = (name: string): Mupdf.PDFDocument => {
  const d = mupdf.Document.openDocument(fixture(name).bytes(), 'application/pdf').asPDF()
  if (!d) throw new Error('pdf')
  return d
}

/** Which layer blocks show in a render for `usage`. */
function shown(doc: Mupdf.PDFDocument, usage: 'View' | 'Print'): Record<string, boolean> {
  const page = doc.loadPage(0)
  const pm = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true, usage)
  const px = pm.getPixels()
  const out: Record<string, boolean> = {}
  for (const [name, [x0, y0, x1, y1]] of Object.entries(LAYER_BLOCKS)) {
    const i = (Math.round((y0 + y1) / 2) * pm.getWidth() + Math.round((x0 + x1) / 2)) * 3
    out[name] = !(px[i] === 255 && px[i + 1] === 255 && px[i + 2] === 255)
  }
  pm.destroy()
  page.destroy()
  return out
}

describe('layers (M16)', () => {
  it('lists layers in the document’s order with their states, locks and print settings', () => {
    const doc = openPdf('layers')
    try {
      expect(
        readLayers(doc).map((l) => [l.name, l.depth, l.visible, l.locked, l.byUsage, l.printDefault])
      ).toEqual([
        ['Base', 0, true, false, false, true],
        ['Notes', 0, false, false, false, false],
        ['Print only', 0, false, false, true, true],
        ['Locked', 0, true, true, false, true]
      ])
      // The listed states match what renders.
      expect(shown(doc, 'View')).toEqual({ Base: true, Notes: false, 'Print only': false, Locked: true })
    } finally {
      doc.destroy()
    }
    const sanitize = openPdf('sanitize')
    expect(readLayers(sanitize).map((l) => [l.name, l.visible])).toEqual([
      ['Hidden layer', false],
      ['Visible layer', true]
    ])
    sanitize.destroy()
    const plain = openPdf('simple')
    expect(readLayers(plain)).toEqual([])
    plain.destroy()
  })

  it('a toggle re-renders (new version) but isn’t an undo step, unsaved or saved', () => {
    const e = new Engine(mupdf)
    expectOk(e.open('d', fixture('layers').bytes()))
    const notes = expectOk(e.layers('d')).find((l) => l.name === 'Notes')
    const locked = expectOk(e.layers('d')).find((l) => l.name === 'Locked')
    const usage = expectOk(e.layers('d')).find((l) => l.name === 'Print only')
    if (!notes || !locked || !usage) throw new Error('layers')
    const before = expectOk(e.editState('d'))
    const r = expectOk(e.setLayerVisible('d', notes.index, true))
    expect(r.state.version).toBeGreaterThan(before.version)
    expect(r.state).toMatchObject({ dirty: false, canUndo: false })
    expect(r.change).toEqual({ pages: 'all', text: true })
    expect(expectOk(e.layers('d')).find((l) => l.name === 'Notes')?.visible).toBe(true)
    expect(e.setLayerVisible('d', locked.index, false)).toMatchObject({
      ok: false,
      error: { code: 'READ_ONLY' }
    })
    expect(e.setLayerVisible('d', usage.index, true)).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED' }
    })
    // Saved files keep the document's own defaults.
    const saved = new mupdf.PDFDocument(expectOk(e.save('d', 'full')).bytes)
    expect(readLayers(saved).find((l) => l.name === 'Notes')?.visible).toBe(false)
    saved.destroy()
  })

  it('printing applies the Print toggles with MuPDF’s print usage, then restores the view', () => {
    const doc = openPdf('layers')
    try {
      const idx = (name: string): number => readLayers(doc).find((l) => l.name === name)?.index ?? -1
      showLayer(doc, idx('Notes'), true)
      expect(shown(doc, 'View').Notes).toBe(true)
      // Print without Notes and without Base.
      const printed = withLayers(
        doc,
        new Map([
          [idx('Notes'), false],
          [idx('Base'), false]
        ]),
        () => shown(doc, 'Print')
      )
      expect(printed).toEqual({ Base: false, Notes: false, 'Print only': true, Locked: true })
      expect(shown(doc, 'View')).toEqual({ Base: true, Notes: true, 'Print only': false, Locked: true })
    } finally {
      doc.destroy()
    }
  })
})
