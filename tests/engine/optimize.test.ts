import type * as Mupdf from 'mupdf'
import { beforeAll, describe, expect, it } from 'vitest'
import { provideMupdf } from '../../src/engine/annotations'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/load-mupdf'
import { analyzeSize } from '../../src/engine/optimize/analyze'
import { LOSSLESS_WRITE, pruneUnusedResources } from '../../src/engine/optimize/lossless'
import { SIZE_CATEGORIES } from '../../src/shared/optimize'
import { fixture } from '../support/fixtures'
import { openPdf, save } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

function open(name: string): { doc: Mupdf.PDFDocument; size: number } {
  const f = fixture(name)
  const bytes = f.bytes()
  const doc = openPdf(mupdf, bytes)
  if (doc.needsPassword()) doc.authenticatePassword(f.userPassword ?? f.ownerPassword ?? '')
  return { doc, size: bytes.length }
}

const sum = (b: ReturnType<typeof analyzeSize>): number => SIZE_CATEGORIES.reduce((s, c) => s + b.bytes[c], 0)

describe('size breakdown (M12)', () => {
  it('adds up to the file size, every category at least zero', () => {
    for (const name of [
      'simple',
      'userPassword',
      'forms',
      'scanned',
      'bloated',
      'textFeatures',
      'signed',
      'attachments'
    ]) {
      const { doc, size } = open(name)
      const b = analyzeSize(doc, size)
      expect(sum(b), name).toBe(size)
      for (const c of SIZE_CATEGORIES) expect(b.bytes[c], `${name} ${c}`).toBeGreaterThanOrEqual(0)
    }
  })

  it('a scan is almost all images', () => {
    const { doc, size } = open('scanPhoto')
    const b = analyzeSize(doc, size)
    expect(b.images).toBe(3)
    expect(b.bytes.images / size).toBeGreaterThan(0.99)
  })

  it('sorts the bloated fixture: twelve images (a soft mask too), two fonts, metadata, content', () => {
    const { doc, size } = open('bloated')
    const b = analyzeSize(doc, size)
    expect(b.images).toBe(12)
    expect(b.fonts).toBe(2)
    expect(b.bytes.metadata).toBeGreaterThan(400)
    expect(b.bytes.content).toBeGreaterThan(300)
    expect(b.bytes.images / size).toBeGreaterThan(0.95)
  })

  it('fonts dominate a text document with embedded fonts', () => {
    const { doc, size } = open('nonLatinGenerated')
    const b = analyzeSize(doc, size)
    expect(b.fonts).toBeGreaterThan(0)
    expect(b.bytes.fonts).toBeGreaterThan(b.bytes.content)
  })

  it('works on files with object streams (dictionaries compressed together)', () => {
    const { doc } = open('bloated')
    const packed = save(doc, 'garbage=4,compress,objstms')
    const b = analyzeSize(openPdf(mupdf, packed), packed.length)
    expect(sum(b)).toBe(packed.length)
    expect(b.images).toBe(11) // the duplicate photo merged
    expect(b.bytes.images / packed.length).toBeGreaterThan(0.95)
  })
})

const CORPUS = [
  'simple',
  'mixedSizes',
  'rotatedCropped',
  'userPassword',
  'ownerRestricted',
  'forms',
  'formsExtra',
  'xfaHybrid',
  'contentEdit',
  'annotated',
  'foreignAnnots',
  'outline',
  'attachments',
  'scanned',
  'scanPhoto',
  'bloated',
  'secrets',
  'sanitize',
  'nonLatinGenerated',
  'vectorHeavy',
  'links',
  'organizer',
  'textFeatures',
  'signed',
  'signedAnnotated'
]

/** Every page rendered at 72 dpi with annotations and form fields, RGB. */
function renders(doc: Mupdf.PDFDocument): Uint8ClampedArray[] {
  const out: Uint8ClampedArray[] = []
  for (let i = 0; i < doc.countPages(); i++) {
    const pm = doc.loadPage(i).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true)
    out.push(new Uint8ClampedArray(pm.getPixels()))
    pm.destroy()
  }
  return out
}

function sameRenders(a: readonly Uint8ClampedArray[], b: readonly Uint8ClampedArray[]): boolean {
  return a.length === b.length && a.every((x, i) => Buffer.from(x).equals(Buffer.from(b[i] ?? [])))
}

function reopen(bytes: Uint8Array, name: string): Mupdf.PDFDocument {
  const doc = openPdf(mupdf, bytes)
  const f = fixture(name)
  if (doc.needsPassword()) doc.authenticatePassword(f.userPassword ?? f.ownerPassword ?? '')
  return doc
}

describe('lossless (M12)', () => {
  it('acceptance: unused resources removed and a lossless rewrite render every page of the corpus pixel for pixel', () => {
    const sizes: Record<string, [number, number]> = {}
    for (const name of CORPUS) {
      const { doc, size } = open(name)
      const before = renders(doc)
      pruneUnusedResources(doc)
      const out = save(doc, LOSSLESS_WRITE)
      sizes[name] = [size, out.length]
      expect(sameRenders(before, renders(reopen(out, name))), name).toBe(true)
    }
    process.stdout.write(`M12 lossless sizes ${JSON.stringify(sizes)}\n`)
  }, 120_000)

  it('the bloated fixture: unused font, graphics state and image gone; the duplicate photo merged', () => {
    const { doc, size } = open('bloated')
    const removed = pruneUnusedResources(doc)
    expect(removed).toBe(3)
    const page = doc.findPage(0).get('Resources')
    expect(page.get('Font', 'F9').isNull()).toBe(true)
    expect(page.get('ExtGState', 'GSUnused').isNull()).toBe(true)
    expect(page.get('XObject', 'Unused').isNull()).toBe(true)
    expect(page.get('Font', 'F1').isNull()).toBe(false)
    expect(page.get('ExtGState', 'GS1').isNull()).toBe(false)
    const out = save(doc, LOSSLESS_WRITE)
    const b = analyzeSize(openPdf(mupdf, out), out.length)
    // 12 images: the unused one is gone and the duplicate photo merged.
    expect(b.images).toBe(10)
    expect(out.length).toBeLessThan(size * 0.4)
  })

  it('a font dictionary shared by two pages keeps what either page uses', () => {
    const doc = new mupdf.PDFDocument()
    const f = (name: string): Mupdf.PDFObject => doc.addSimpleFont(new mupdf.Font(name))
    const fonts = doc.addObject({ F1: f('Helvetica'), F2: f('Courier'), F3: f('Times-Roman') })
    const res = (): Mupdf.PDFObject => doc.addObject({ Font: fonts })
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, res(), 'BT /F1 12 Tf 10 10 Td (a) Tj ET'))
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, res(), 'BT /F2 12 Tf 10 10 Td (b) Tj ET'))
    expect(pruneUnusedResources(doc)).toBe(1)
    const shared = doc.findPage(0).get('Resources').get('Font')
    expect(shared.get('F1').isNull()).toBe(false)
    expect(shared.get('F2').isNull()).toBe(false)
    expect(shared.get('F3').isNull()).toBe(true)
  })

  it('resources used by content that doesn’t parse are kept', () => {
    const doc = new mupdf.PDFDocument()
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'))
    const res = doc.addObject({ Font: { F1: font, F2: font } })
    // An unterminated string: the content can't be read, so nothing is known unused.
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, res, 'BT /F1 12 Tf 10 10 Td (oops Tj ET'))
    expect(pruneUnusedResources(doc)).toBe(0)
    expect(doc.findPage(0).get('Resources').get('Font').get('F2').isNull()).toBe(false)
  })

  it('a form’s and an appearance’s own resources are pruned by their own content', () => {
    const { doc } = open('bloated')
    const form = doc.findPage(1).get('Resources').get('XObject').get('Fm')
    form
      .get('Resources')
      .get('XObject')
      .put('Extra', doc.findPage(0).get('Resources').get('XObject').get('Photo'))
    const stamp = doc.findPage(1).get('Annots').get(0).get('AP').get('N')
    stamp
      .get('Resources')
      .get('XObject')
      .put('Extra', doc.findPage(0).get('Resources').get('XObject').get('Photo'))
    expect(pruneUnusedResources(doc)).toBe(5)
    expect(form.get('Resources').get('XObject').get('ImF').isNull()).toBe(false)
    expect(form.get('Resources').get('XObject').get('Extra').isNull()).toBe(true)
    expect(stamp.get('Resources').get('XObject').get('ImS').isNull()).toBe(false)
    expect(stamp.get('Resources').get('XObject').get('Extra').isNull()).toBe(true)
  })
})
