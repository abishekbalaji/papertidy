import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { countInRect, openPdf, renderRgb, save, saveForInterop } from './helpers'

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

const blue = (r: number, g: number, b: number): boolean => b > 150 && r < 100 && g < 120
const green = (r: number, g: number, b: number): boolean => g > 120 && r < 80 && b < 80

/**
 * A stamp whose appearance we write: a form XObject with `content` in a
 * w × h box, drawn into /Rect (user space). `matrix` rotates it.
 */
function signatureStamp(
  doc: Mupdf.PDFDocument,
  page: Mupdf.PDFPage,
  rect: [number, number, number, number],
  w: number,
  h: number,
  content: string,
  resources: Mupdf.PDFObject,
  matrix: number[] = [1, 0, 0, 1, 0, 0]
): Mupdf.PDFAnnotation {
  const a = page.createAnnotation('Stamp')
  const o = a.getObject()
  const ap = doc.addStream(content, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, w, h],
    Matrix: matrix,
    Resources: resources
  })
  o.put('AP', doc.addObject({ N: ap }))
  o.put('Rect', rect)
  o.put('Name', doc.newName('FolioSignature'))
  o.put('FolioSig', true)
  return a
}

/** Two strokes of a "signature", vector, in a 200 × 60 box. */
const STROKES = 'q 1 J 1 j 3 w 0 0 0.8 RG 10 30 m 50 55 l 90 10 l 130 50 l 190 20 l S 20 12 m 180 12 l S Q'

describe('M7 spikes', () => {
  it('S30 stamps with our own appearance: vector, image, rotated; MuPDF leaves them alone', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const page = doc.loadPage(0)
    // Vector, at user space x 100..300, y 500..560 (page space y 232..292).
    const v = signatureStamp(doc, page, [100, 500, 300, 560], 200, 60, STROKES, doc.newDictionary())
    // Image: a green square with a transparent hole, 2:1.
    const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 80, 40], true)
    const px = pm.getPixels()
    for (let i = 0; i < 80 * 40; i++) {
      const x = i % 80
      px.set(x < 20 || x >= 60 ? [0, 170, 0, 255] : [0, 0, 0, 0], i * 4)
    }
    const img = doc.addImage(new mupdf.Image(pm))
    signatureStamp(
      doc,
      page,
      [100, 400, 260, 480],
      80,
      40,
      'q 80 0 0 40 0 0 cm /Im0 Do Q',
      doc.addObject({ XObject: { Im0: img } })
    )
    // Rotated 90° (counter-clockwise): the 200 × 60 box becomes 60 × 200 in /Rect.
    signatureStamp(
      doc,
      page,
      [400, 400, 460, 600],
      200,
      60,
      STROKES,
      doc.newDictionary(),
      [0, 1, -1, 0, 0, 0]
    )
    const apBefore = v.getObject().get('AP', 'N').readStream().asString()

    const bytes = save(doc, 'incremental')
    const re = openPdf(mupdf, bytes)
    const img0 = renderRgb(mupdf, re.loadPage(0))
    const vec = countInRect(img0, [100, 232, 300, 292], blue).hits
    const pic = countInRect(img0, [100, 312, 260, 392], green).hits
    const hole = countInRect(img0, [150, 320, 210, 384], green).hits
    // Rotated: blue in the tall box, none to its side.
    const rot = countInRect(img0, [400, 192, 460, 392], blue).hits
    log('S30 vector', vec, 'image', pic, 'hole', hole, 'rotated', rot)
    expect(vec).toBeGreaterThan(300)
    expect(pic).toBeGreaterThan(3000)
    expect(hole).toBe(0)
    expect(rot).toBeGreaterThan(300)
    saveForInterop('m7-spike-stamps.pdf', bytes)

    // The engine sees them as stamps that can be moved and resized; moving and resizing keep our appearance.
    const e = new Engine(mupdf)
    expect(e.open('d', bytes).ok).toBe(true)
    const list = e.pageAnnotations('d', 0)
    if (!list.ok) throw new Error('list')
    const ours = list.value.filter((a) => a.type === 'Stamp')
    log(
      'S30 engine',
      ours.map((a) => ({ id: a.id, movable: a.movable, resizable: a.resizable, editable: a.editable }))
    )
    const first = ours[0]
    if (!first) throw new Error('none')
    expect(first.movable && first.resizable).toBe(true)
    expect(e.apply('d', { kind: 'moveAnnotations', page: 0, ids: [first.id], dx: 50, dy: 20 }).ok).toBe(true)
    const [x0, y0, x1, y1] = first.rect
    expect(
      e.apply('d', {
        kind: 'resizeAnnotation',
        page: 0,
        id: first.id,
        rect: [x0 + 50, y0 + 20, x1 + 150, y1 + 60]
      }).ok
    ).toBe(true)
    const saved = e.save('d', 'full')
    if (!saved.ok) throw new Error('save')
    const after = openPdf(mupdf, saved.value.bytes)
    const annot = after
      .loadPage(0)
      .getAnnotations()
      .find((a) => a.getObject().asIndirect() === first.id)
    const apAfter = annot?.getObject().get('AP', 'N').readStream().asString()
    log('S30 AP kept after move+resize', apAfter === apBefore)
    expect(apAfter).toBe(apBefore)
    const img1 = renderRgb(mupdf, after.loadPage(0))
    // Moved right 50, down 20; twice as wide: blue now around x 150..450.
    expect(countInRect(img1, [320, 252, 440, 352], blue).hits).toBeGreaterThan(100)
  })

  it('S31 flatten only the signature stamps, in one undo step', () => {
    const doc = openPdf(mupdf, fixture('annotated').bytes())
    const page = doc.loadPage(0)
    signatureStamp(doc, page, [300, 600, 500, 660], 200, 60, STROKES, doc.newDictionary())
    const bytes = save(doc, 'garbage')
    const d = openPdf(mupdf, bytes)
    d.enableJournal()
    const types = (): string[] =>
      d
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getType())
    const before = types()
    d.beginOperation('Flatten Signatures')
    const kept = new Map<number, Mupdf.PDFObject[]>()
    for (let p = 0; p < d.countPages(); p++) {
      const obj = d.findPage(p)
      const annots = obj.get('Annots')
      if (!annots.isArray()) continue
      const all: Mupdf.PDFObject[] = []
      annots.forEach((a) => all.push(a))
      kept.set(
        p,
        all.filter((a) => a.get('FolioSig').isNull())
      )
      const sig = d.newArray()
      for (const a of all) if (!a.get('FolioSig').isNull()) sig.push(a)
      obj.put('Annots', sig)
    }
    d.bake(true, false)
    for (const [p, list] of kept) {
      const arr = d.newArray()
      for (const a of list) arr.push(a)
      d.findPage(p).put('Annots', arr)
    }
    d.endOperation()
    // A page loaded before is stale (D-003): read a saved copy.
    const flat = openPdf(mupdf, save(d, 'garbage'))
    const after = flat
      .loadPage(0)
      .getAnnotations()
      .map((a) => a.getType())
    log('S31 before', before, 'after', after)
    expect(after).toEqual(before.filter((t, i) => !(t === 'Stamp' && i === before.length - 1)))
    expect(countInRect(renderRgb(mupdf, flat.loadPage(0)), [300, 132, 500, 192], blue).hits).toBeGreaterThan(
      300
    )
    d.undo()
    const undone = openPdf(mupdf, save(d, 'garbage'))
    expect(
      undone
        .loadPage(0)
        .getAnnotations()
        .map((a) => a.getType())
    ).toEqual(before)
  })
})
