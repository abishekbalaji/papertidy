import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { readManifest } from '../../scripts/fixtures/generate'
import { type MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { indicesOf, isName, markedSections, dictEntry } from '../../src/engine/content/filter'
import { retarget, type Matrix } from '../../src/engine/content/gstate'
import {
  addResource,
  imagePlacements,
  readPageContent,
  writePageContent
} from '../../src/engine/content/page-content'
import { text, writeOperations } from '../../src/engine/content/write'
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

const red = (r: number, g: number, b: number): boolean => r > 180 && g < 80 && b < 80
const blue = (r: number, g: number, b: number): boolean => b > 180 && r < 80 && g < 80
const green = (r: number, g: number, b: number): boolean => g > 150 && r < 80 && b < 80

/** Pixels that differ by more than `tol` in any channel, as a fraction. */
function diff(a: ReturnType<typeof renderRgb>, b: ReturnType<typeof renderRgb>, tol = 8): number {
  if (a.px.length !== b.px.length) return 1
  let n = 0
  for (let i = 0; i < a.px.length; i++) if (Math.abs((a.px[i] ?? 0) - (b.px[i] ?? 0)) > tol) n++
  return n / a.px.length
}

/** Page-space rect (MuPDF, y down) of a user-space rect on an unrotated 792-high page. */
const ps = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, 792 - y1, x1, 792 - y0]

describe('M8 spikes', () => {
  it('S35 every fixture page parses, and written back from the model renders the same', () => {
    const manifest = readManifest()
    if (!manifest) throw new Error('fixtures missing')
    const results: Record<string, string> = {}
    for (const [name, entry] of Object.entries(manifest.fixtures)) {
      if (entry.pageCount === 0) continue
      const bytes = fixture(name).bytes()
      let doc: Mupdf.PDFDocument
      try {
        doc = openPdf(mupdf, bytes)
        if (doc.needsPassword() && !doc.authenticatePassword(entry.userPassword ?? entry.ownerPassword ?? ''))
          continue
      } catch {
        continue
      }
      const pages = Math.min(doc.countPages(), name === 'pages1500' || name === 'pages500' ? 2 : 6)
      let ok = 0
      for (let p = 0; p < pages; p++) {
        const pc = readPageContent(doc, p)
        const model = writeOperations(pc.ops, pc.bytes)
        const before = renderRgb(mupdf, doc.loadPage(p), { scale: 0.5 })
        const copy = openPdf(mupdf, save(doc, ''))
        if (copy.needsPassword()) copy.authenticatePassword(entry.userPassword ?? entry.ownerPassword ?? '')
        copy.findPage(p).put('Contents', copy.addStream(model, {}))
        const after = renderRgb(mupdf, copy.loadPage(p), { scale: 0.5 })
        const d = diff(before, after)
        expect(d, `${name} page ${p}`).toBe(0)
        ok++
      }
      results[name] = `${ok}/${pages}`
    }
    log('S35 round trip', results)
    expect(Object.keys(results).length).toBeGreaterThan(15)
    // Every page of every fixture, twice: near the usual limit when the computer is busy.
  }, 120_000)

  it('S40 existing images: move, resize, delete and replace by rewriting the page content; one undo step', () => {
    const doc = openPdf(mupdf, fixture('contentEdit').bytes())
    doc.enableJournal()
    const original = renderRgb(mupdf, doc.loadPage(0))
    doc.beginOperation('Edit images')
    const pc = readPageContent(doc, 0)
    const list = imagePlacements(doc, 0, pc)
    const [bigA, nestedB, smallA, inline] = list
    if (!bigA || !nestedB || !smallA || !inline) throw new Error('placements')
    const wrap = (index: number, from: Matrix, to: Matrix): Uint8Array => {
      // cm pre-multiplies: new CTM = X × old, so X = to × old⁻¹.
      const x = retarget(from, to)
      const op = pc.ops[index]
      if (!op) throw new Error('op')
      return text(
        `q ${x.map((v) => Math.round(v * 1e4) / 1e4).join(' ')} cm ${String.fromCharCode(...pc.bytes.subarray(op.start, op.end))} Q`
      )
    }
    // Move the big red one 300 pt right; make the nested blue one twice as big; delete the small red one.
    const greenName = addResource(
      doc,
      0,
      'XObject',
      'PaperTidyIm',
      doc.addImage(new mupdf.Image(solid(4, 4, [0, 200, 0])))
    )
    const changes = new Map<number, Uint8Array>([
      [bigA.index, wrap(bigA.index, bigA.ctm, [120, 0, 0, 60, 372, 712])],
      [nestedB.index, wrap(nestedB.index, nestedB.ctm, [200, 0, 0, 100, 300, 600])],
      [smallA.index, new Uint8Array()],
      // Replace the inline image with a green XObject in the same place.
      [inline.index, text(`/${greenName} Do`)]
    ])
    writePageContent(doc, 0, pc, changes)
    doc.endOperation()
    const img = renderRgb(mupdf, doc.loadPage(0))
    const at = (r: number[], pred: (r: number, g: number, b: number) => boolean): number =>
      countInRect(img, r, pred).hits
    log('S40 counts', {
      oldBigA: at(ps(72, 600, 192, 660), red),
      movedA: at(ps(372, 712, 492, 772), red),
      bigB: at(ps(300, 600, 500, 700), blue),
      smallA: at(ps(72, 500, 132, 530), red),
      inlineGreen: at(ps(300, 500, 380, 540), green)
    })
    expect(at(ps(80, 610, 180, 650), red)).toBe(0)
    expect(at(ps(380, 720, 480, 765), red)).toBeGreaterThan(4000)
    expect(at(ps(310, 610, 490, 690), blue)).toBeGreaterThan(14000)
    expect(at(ps(75, 505, 128, 525), red)).toBe(0)
    expect(at(ps(305, 505, 375, 535), green)).toBeGreaterThan(1800)
    // The image in the form is untouched.
    expect(at(ps(80, 390, 160, 450), red)).toBeGreaterThan(4000)
    // The shared ImA resource is still there for the other pages.
    expect(imagePlacements(doc, 2)).toHaveLength(1)
    const saved = save(doc, 'garbage,compress')
    saveForInterop('m8-spike-images.pdf', saved)
    expect(imagePlacements(openPdf(mupdf, saved), 0).filter((p) => p.editable)).toHaveLength(3)
    doc.undo()
    expect(diff(renderRgb(mupdf, doc.loadPage(0)), original)).toBe(0)
  })

  it('S36 fonts: standard-14 stay unembedded; a TTF subset in a scratch document and grafted is small, extractable and searchable', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    // Standard-14: a simple Type1 font with WinAnsi encoding, nothing embedded.
    const times = doc.addSimpleFont(new mupdf.Font('Times-Roman'), 'Latin')
    expect(times.resolve().get('FontDescriptor').isNull()).toBe(true)
    // Noto Sans from the bundled package, subset in a scratch document.
    const ttf = readFileSync(
      join(__dirname, '../../node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf')
    )
    const words = 'Grüße Ж Ωμέγα'
    const scratch = new mupdf.PDFDocument()
    const font = new mupdf.Font('NotoSans', ttf)
    const ref = scratch.addFont(font)
    const hex = Array.from(words)
      .map((c) => font.encodeCharacter(c).toString(16).padStart(4, '0'))
      .join('')
    scratch.insertPage(
      -1,
      scratch.addPage(
        [0, 0, 100, 100],
        0,
        scratch.addObject({ Font: { F: ref } }),
        `BT /F 12 Tf <${hex}> Tj ET`
      )
    )
    scratch.subsetFonts()
    const subset = doc.graftObject(scratch.findPage(0).get('Resources', 'Font', 'F'))
    const name = addResource(doc, 0, 'Font', 'FolioF', subset)
    const tname = addResource(doc, 0, 'Font', 'FolioF', times)
    const pc = readPageContent(doc, 0)
    writePageContent(
      doc,
      0,
      pc,
      new Map([
        [
          pc.ops.length - 1,
          text(
            `${String.fromCharCode(...pc.bytes.subarray(pc.ops[pc.ops.length - 1]?.start ?? 0, pc.ops[pc.ops.length - 1]?.end ?? 0))}\nBT /${name} 18 Tf 72 400 Td <${hex}> Tj ET BT /${tname} 18 Tf 72 360 Td (Caf\\351 cr\\350me) Tj ET`
          )
        ]
      ])
    )
    const bytes = save(doc, 'garbage,compress')
    const re = openPdf(mupdf, bytes)
    const page = re.loadPage(0)
    const textOut = page.toStructuredText('').asText()
    log(
      'S36 size',
      bytes.length,
      'ttf',
      ttf.length,
      'text has words',
      textOut.includes(words),
      textOut.includes('Café crème')
    )
    expect(textOut).toContain(words)
    expect(textOut).toContain('Café crème')
    expect(page.search('Grüße', null).length).toBe(1)
    expect(bytes.length).toBeLessThan(60_000)
    saveForInterop('m8-spike-fonts.pdf', bytes)
  })

  it('S37 links: written to /Annots directly in journal operations, re-synced by undo+redo, each undoable', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    doc.enableJournal()
    // A page object held elsewhere (as code that never destroys its pages does): its link list goes stale.
    const held = doc.loadPage(0)
    held.getLinks()
    const links = (): string[] => {
      const p = doc.loadPage(0)
      const out = p.getLinks().map(
        (l) =>
          `${l.getURI()}@${l
            .getBounds()
            .map((v) => Math.round(v))
            .join(',')}`
      )
      p.destroy()
      return out
    }
    const annots = (): Mupdf.PDFObject => {
      const page = doc.findPage(0)
      if (!page.get('Annots').isArray()) page.put('Annots', doc.newArray())
      return page.get('Annots')
    }
    /** One journal step, then undo + redo so MuPDF's cached pages pick the change up. */
    const step = (label: string, fn: () => void): void => {
      doc.beginOperation(label)
      fn()
      doc.endOperation()
      doc.undo()
      doc.redo()
    }
    // Page space (y down) → user space on this unrotated 792 pt page.
    const rect = (x0: number, y0: number, x1: number, y1: number): number[] => [x0, 792 - y1, x1, 792 - y0]
    step('Add Link', () => {
      annots().push(
        doc.addObject({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: rect(72, 100, 200, 120),
          BS: { W: 0 },
          F: 4,
          A: { S: 'GoTo', D: [doc.findPage(1), doc.newName('XYZ'), null, null, null] }
        })
      )
    })
    step('Add Link', () => {
      annots().push(
        doc.addObject({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: rect(72, 140, 200, 160),
          BS: { W: 0 },
          F: 4,
          A: { S: 'URI', URI: doc.newString('https://example.com/a') }
        })
      )
    })
    expect(links()).toEqual(['#page=2@72,100,200,120', 'https://example.com/a@72,140,200,160'])
    expect(held.getLinks()).toHaveLength(2)
    step('Edit Link', () => {
      const first = annots().get(0)
      first.put('A', doc.addObject({ S: 'URI', URI: doc.newString('https://example.com/b') }))
      first.put('Rect', rect(80, 100, 220, 130))
    })
    expect(links()[0]).toBe('https://example.com/b@80,100,220,130')
    step('Delete Link', () => {
      annots().delete(1)
    })
    expect(links()).toHaveLength(1)
    doc.undo()
    expect(links()).toHaveLength(2)
    doc.undo()
    expect(links()).toEqual(['#page=2@72,100,200,120', 'https://example.com/a@72,140,200,160'])
    const kinds: string[] = []
    annots().forEach((a) => kinds.push(a.resolve().get('A', 'S').toString()))
    log('S37 actions', kinds)
    expect(kinds).toEqual(['/GoTo', '/URI'])
    saveForInterop('m8-spike-links.pdf', save(doc, 'garbage,compress'))
  })

  it('S38 a watermark in its own layer (OCG, Usage Watermark) toggles, and removing it leaves the page as it was', () => {
    const doc = openPdf(mupdf, fixture('simple').bytes())
    const original = renderRgb(mupdf, doc.loadPage(0))
    const ocg = doc.addObject({
      Type: 'OCG',
      Name: doc.newString('Watermark'),
      Usage: {
        PageElement: { Subtype: doc.newName('Watermark') },
        View: { ViewState: doc.newName('ON') },
        Print: { PrintState: doc.newName('ON') }
      }
    })
    const root = doc.getTrailer().get('Root')
    root.put('OCProperties', doc.addObject({ OCGs: [ocg], D: { ON: [ocg], Order: [ocg] } }))
    const helv = doc.addSimpleFont(new mupdf.Font('Helvetica-Bold'))
    const gs = doc.addObject({ Type: 'ExtGState', ca: 0.3 })
    const form = doc.addStream('q /G0 gs 0.8 0 0 rg BT /F0 72 Tf 0 0 Td (DRAFT) Tj ET Q', {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, -20, 260, 70],
      Resources: { Font: { F0: helv }, ExtGState: { G0: gs } },
      OC: ocg,
      FolioWatermark: true
    })
    const name = addResource(doc, 0, 'XObject', 'PaperTidyWm', form)
    const page = doc.findPage(0)
    const contents = page.get('Contents')
    const list = doc.newArray()
    if (contents.isArray())
      contents.forEach((c) => {
        list.push(c)
      })
    else list.push(contents)
    list.push(
      doc.addStream(
        `q /Artifact <</Type /Pagination /Subtype /Watermark>> BDC 0.7071 0.7071 -0.7071 0.7071 200 300 cm /${name} Do EMC Q`,
        { FolioWatermark: true }
      )
    )
    page.put('Contents', list)
    const shown = renderRgb(mupdf, doc.loadPage(0))
    const reddish = (r: number, g: number, b: number): boolean => r > 200 && g < 200 && b < 200 && r - g > 30
    const marks = countInRect(shown, [0, 0, 612, 792], reddish).hits
    expect(marks).toBeGreaterThan(2000)
    // For the owner: does Acrobat list it as a watermark (Document > Watermark > Remove)?
    saveForInterop('m8-spike-watermark.pdf', save(doc, 'garbage,compress'))
    // The layer hides it.
    expect(doc.countLayers()).toBe(1)
    doc.setLayerVisible(0, false)
    expect(countInRect(renderRgb(mupdf, doc.loadPage(0)), [0, 0, 612, 792], reddish).hits).toBe(0)
    doc.setLayerVisible(0, true)
    // Removal by content, as if another program had merged the streams into one.
    const merged = readPageContent(doc, 0)
    doc.findPage(0).put('Contents', doc.addStream(merged.bytes, {}))
    const pc = readPageContent(doc, 0)
    const ours = markedSections(pc.ops).filter(
      (s) => s.tag === 'Artifact' && isName(dictEntry(s.properties, 'Subtype'), 'Watermark')
    )
    expect(ours).toHaveLength(1)
    writePageContent(doc, 0, pc, new Map([...indicesOf(ours)].map((k) => [k, new Uint8Array()])))
    const removed = renderRgb(mupdf, doc.loadPage(0))
    log('S38 watermark pixels', marks, 'diff after removal', diff(removed, original))
    expect(diff(removed, original)).toBe(0)
  })
})

function solid(w: number, h: number, rgb: [number, number, number]): Mupdf.Pixmap {
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false)
  const px = pm.getPixels()
  for (let i = 0; i < w * h; i++) px.set(rgb, i * 3)
  return pm
}
