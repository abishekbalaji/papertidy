import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { countInRect, openPdf, renderRgb, save } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

const near = (r: number, g: number, b: number, c: readonly number[], tol = 60) =>
  Math.abs(r - (c[0] ?? 0)) < tol && Math.abs(g - (c[1] ?? 0)) < tol && Math.abs(b - (c[2] ?? 0)) < tol

/** A Square annotation with a hand-written magenta appearance, the way another app might write one. */
function foreignSquare(doc: Mupdf.PDFDocument, page: Mupdf.PDFPage, rect: Mupdf.Rect): Mupdf.PDFAnnotation {
  const a = page.createAnnotation('Square')
  a.setRect(rect)
  a.setColor([0, 0, 1]) // MuPDF would draw a blue border
  a.update()
  const w = rect[2] - rect[0]
  const h = rect[3] - rect[1]
  // Custom AP: a filled magenta box, which MuPDF never generates for /C [0 0 1].
  a.setAppearance(
    null,
    null,
    mupdf.Matrix.identity,
    [0, 0, w, h],
    doc.newDictionary(),
    `1 0 1 rg 0 0 ${w} ${h} re f`
  )
  return a
}

describe('M4 spikes', () => {
  it('S11 free text: what MuPDF draws for font, colour, border and background', () => {
    const doc = openPdf(mupdf, fixture('rotatedCropped').bytes())
    for (const pageIndex of [0, 1]) {
      const page = doc.loadPage(pageIndex)
      const rect: Mupdf.Rect = [100, 100, 300, 160]
      const a = page.createAnnotation('FreeText')
      a.setRect(rect)
      a.setContents('WWWWWWWW WWWW')
      a.setDefaultAppearance('Helv', 20, [1, 0, 0])
      a.setBorderWidth(3)
      // For FreeText, /C is the background (MuPDF has no /IC for FreeText: it throws).
      a.setColor([0, 0, 1])
      expect(() => {
        a.setInteriorColor([1, 1, 0])
      }).toThrow()
      a.update()
      const bounds = a.getBounds()
      const img = renderRgb(mupdf, page)
      const red = countInRect(img, bounds, (r, g, b) => near(r, g, b, [255, 0, 0])).hits
      const blue = countInRect(img, bounds, (r, g, b) => near(r, g, b, [0, 0, 255])).hits
      log('S11 page', pageIndex, { bounds, red, blue })
      // Text (and the border, drawn in the text colour) red; background blue.
      expect(red).toBeGreaterThan(1000)
      expect(blue).toBeGreaterThan(5000)
      const ap = Buffer.from(a.getObject().get('AP', 'N').readStream().asUint8Array()).toString('latin1')
      // The border is stroked in the DA colour, not a colour of its own.
      expect(ap).toContain('1 0 0 RG')
      // On the /Rotate 90 page the text is turned to read upright on screen.
      if (pageIndex === 1) expect(ap).toContain('0 1 -1 0')
    }
  })

  it('S12 moving a foreign annotation without update() keeps its appearance', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const page = doc.loadPage(0)
    foreignSquare(doc, page, [100, 300, 200, 380])
    const foreign = save(doc, 'garbage=1,compress')

    const magentaAt = (d: Mupdf.PDFDocument, rect: Mupdf.Rect): number =>
      countInRect(renderRgb(mupdf, d.loadPage(0)), rect, (r, g, b) => near(r, g, b, [255, 0, 255])).hits

    for (const how of ['setRect', 'raw /Rect'] as const) {
      const d = openPdf(mupdf, foreign)
      d.enableJournal()
      const p = d.loadPage(0)
      const a = p.getAnnotations()[0]
      if (!a) throw new Error('no annot')
      const before = magentaAt(d, [100, 300, 200, 380])
      d.beginOperation('Move')
      if (how === 'setRect') {
        a.setRect([300, 300, 400, 380])
      } else {
        // PDF user space: page space through the inverse of getTransform().
        const inv = mupdf.Matrix.invert(p.getTransform())
        const r = mupdf.Rect.transform([300, 300, 400, 380], inv)
        a.getObject().put('Rect', [r[0], r[1], r[2], r[3]])
      }
      d.endOperation()
      const live = magentaAt(d, [300, 300, 400, 380])
      const oldSpot = magentaAt(d, [100, 300, 200, 380])
      const out = save(d, 'incremental')
      const re = openPdf(mupdf, out)
      const afterSave = magentaAt(re, [300, 300, 400, 380])
      log('S12', how, { before, live, oldSpot, afterSave, bounds: a.getBounds() })
      expect(before).toBeGreaterThan(7000)
      if (how === 'setRect') {
        // setRect marks the appearance stale: MuPDF draws its own (blue border) instead.
        expect(live).toBe(0)
      } else {
        // Editing /Rect directly moves the foreign appearance with it, through save.
        expect(live).toBe(before)
        expect(afterSave).toBe(before)
      }
      d.undo()
      expect(magentaAt(d, [100, 300, 200, 380])).toBe(before)
    }
  })

  it('S13 flatten only some annotations: detach the others, bake, reattach', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const page = doc.loadPage(0)
    const rects: Mupdf.Rect[] = [
      [100, 300, 160, 360],
      [200, 300, 260, 360],
      [300, 300, 360, 360]
    ]
    for (const r of rects) {
      const a = page.createAnnotation('Square')
      a.setRect(r)
      a.setColor([1, 0, 0])
      a.setInteriorColor([1, 0, 0])
      a.update()
    }
    const bytes = save(doc, 'garbage=1,compress')

    const d = openPdf(mupdf, bytes)
    const pageObj = d.findPage(0)
    const annots = pageObj.get('Annots')
    const all: Mupdf.PDFObject[] = []
    annots.forEach((v) => all.push(v))
    const keep = all.slice(1) // flatten only the first
    // Detach the ones to keep.
    pageObj.put('Annots', d.newArray())
    pageObj.get('Annots').push(all[0])
    d.bake(true, false)
    const after = d.findPage(0).get('Annots')
    const arr = after.isArray() ? after : d.newArray()
    for (const k of keep) arr.push(k)
    d.findPage(0).put('Annots', arr)
    const out = save(d, 'garbage=1,compress')

    const re = openPdf(mupdf, out)
    const rp = re.loadPage(0)
    const types = rp.getAnnotations().map((a) => a.getType())
    const contentsOnly = renderRgb(mupdf, rp, { annots: false })
    const redInContents = rects.map(
      (r) => countInRect(contentsOnly, r, (rr, g, b) => near(rr, g, b, [255, 0, 0])).hits
    )
    log('S13', { annotsLeft: types, redInPageContents: redInContents })
    expect(types).toEqual(['Square', 'Square'])
    expect(redInContents[0]).toBeGreaterThan(1000)
    expect(redInContents[1]).toBe(0)
  })

  it('S14 note with a popup and a reply (IRT) survives save and reopen', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const page = doc.loadPage(0)
    const note = page.createAnnotation('Text')
    note.setRect([500, 100, 520, 120])
    note.setContents('Parent note')
    note.setAuthor('Ann')
    note.setPopup([520, 100, 720, 200])
    note.update()
    const reply = page.createAnnotation('Text')
    reply.setRect([500, 100, 520, 120])
    reply.setContents('A reply')
    reply.setAuthor('Bob')
    reply.getObject().put('IRT', note.getObject())
    reply.getObject().put('RT', 'R')
    reply.update()
    const out = save(doc, 'garbage=1,compress')

    const re = openPdf(mupdf, out)
    const rp = re.loadPage(0)
    const list = rp.getAnnotations()
    const annotsArray = re.findPage(0).get('Annots')
    const subtypes: string[] = []
    annotsArray.forEach((v) => subtypes.push(v.get('Subtype').asName()))
    const parentNum = list[0]?.getObject().asIndirect()
    const irt = list[1]?.getObject().get('IRT')
    log('S14', {
      getAnnotations: list.map((a) => a.getType()),
      inAnnotsArray: subtypes,
      parentNum,
      irtNum: irt?.asIndirect(),
      rt: list[1]?.getObject().get('RT').toString(),
      popup: list[0]?.getObject().get('Popup').isNull() === false,
      popupRect: list[0]?.getPopup()
    })
    expect(irt?.asIndirect()).toBe(parentNum)
  })

  it('S15 standard stamps render; an image stamp keeps its transparency', () => {
    const names = [
      'Approved',
      'AsIs',
      'Confidential',
      'Departmental',
      'Draft',
      'Experimental',
      'Expired',
      'Final',
      'ForComment',
      'ForPublicRelease',
      'NotApproved',
      'NotForPublicRelease',
      'Sold',
      'TopSecret'
    ]
    const doc = openPdf(mupdf, fixture('pages500').bytes())
    const inked: Record<string, number> = {}
    names.forEach((name, i) => {
      const page = doc.loadPage(i)
      const a = page.createAnnotation('Stamp')
      a.setRect([150, 300, 450, 380])
      a.setIcon(name)
      a.update()
      const contentsOnly = renderRgb(mupdf, page, { annots: false })
      const withAnnots = renderRgb(mupdf, page)
      // Dark pixels the stamp adds over the page's own content.
      const base = countInRect(contentsOnly, a.getBounds(), (r, g, b) => r + g + b < 600).hits
      inked[name] = countInRect(withAnnots, a.getBounds(), (r, g, b) => r + g + b < 600).hits - base
    })
    log('S15 inked pixels per stamp', inked)
    for (const n of names) expect(inked[n]).toBeGreaterThan(200)

    // Image stamp: left half opaque red, right half fully transparent.
    // (Pixmap.clear() makes every pixel opaque, so set alpha explicitly.)
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 100, 50], true)
    const px = pm.getPixels()
    for (let y = 0; y < 50; y++)
      for (let x = 0; x < 100; x++) {
        const i = (y * 100 + x) * 4
        const opaque = x < 50
        px[i] = opaque ? 255 : 0
        px[i + 1] = 0
        px[i + 2] = 0
        px[i + 3] = opaque ? 255 : 0
      }
    const png = pm.asPNG().slice()
    const page = doc.loadPage(20)
    const before = renderRgb(mupdf, page)
    const a = page.createAnnotation('Stamp')
    a.setRect([100, 100, 300, 200])
    a.setStampImage(new mupdf.Image(png))
    a.update()
    const reopened = openPdf(mupdf, save(doc, 'garbage=1,compress')).loadPage(20)
    const img = renderRgb(mupdf, reopened)
    const bright = (im: typeof img) =>
      countInRect(im, [200, 100, 300, 200], (r, g, b) => r + g + b > 700).hits
    const redLeft = countInRect(img, [100, 100, 200, 200], (r, g, b) => near(r, g, b, [255, 0, 0])).hits
    log('S15 image stamp', { redLeft, rightBefore: bright(before), rightNow: bright(img) })
    expect(redLeft).toBeGreaterThan(5000)
    // The transparent half shows the page beneath (edge pixels blend, hence 2 %).
    expect(Math.abs(bright(img) - bright(before))).toBeLessThan(bright(before) * 0.02)
  })

  it('S16 listing annotations on 1500 pages; ids through undo, redo and saves', () => {
    const doc = openPdf(mupdf, fixture('pages1500').bytes())
    for (let i = 0; i < 1500; i += 5) {
      const p = doc.loadPage(i)
      const a = p.createAnnotation('Square')
      a.setRect([100, 100, 200, 200])
      a.update()
    }
    const bytes = save(doc, 'incremental')

    const d1 = openPdf(mupdf, bytes)
    let t = performance.now()
    let viaPages = 0
    for (let i = 0; i < d1.countPages(); i++) viaPages += d1.loadPage(i).getAnnotations().length
    const loadPagesMs = performance.now() - t

    const d2 = openPdf(mupdf, bytes)
    t = performance.now()
    let viaObjects = 0
    for (let i = 0; i < d2.countPages(); i++) {
      const annots = d2.findPage(i).get('Annots')
      if (annots.isArray()) viaObjects += annots.length
    }
    const objectsMs = performance.now() - t
    log('S16 listing', {
      viaPages,
      loadPagesMs: Math.round(loadPagesMs),
      viaObjects,
      objectsMs: Math.round(objectsMs)
    })
    expect(viaObjects).toBe(viaPages)

    // Ids: object numbers through undo/redo and saves.
    const d = openPdf(mupdf, fixture('simple').bytes())
    d.enableJournal()
    const p = d.loadPage(0)
    d.beginOperation('Add')
    const a = p.createAnnotation('Square')
    a.setRect([100, 100, 200, 200])
    a.update()
    d.endOperation()
    const num = a.getObject().asIndirect()
    d.undo()
    const afterUndo = d.loadPage(0).getAnnotations().length
    d.redo()
    const afterRedo = d
      .loadPage(0)
      .getAnnotations()
      .map((x) => x.getObject().asIndirect())
    const inc = openPdf(mupdf, save(d, 'incremental'))
      .loadPage(0)
      .getAnnotations()
      .map((x) => x.getObject().asIndirect())
    const full = openPdf(mupdf, save(d, 'garbage=1,compress'))
      .loadPage(0)
      .getAnnotations()
      .map((x) => x.getObject().asIndirect())
    log('S16 ids', { num, afterUndo, afterRedo, incremental: inc, full })
    expect(afterRedo).toEqual([num])
    expect(inc).toEqual([num])
  })
})
