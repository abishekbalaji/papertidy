import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { provideMupdf } from '../../src/engine/annotations/annotations'
import { imagesToPdf } from '../../src/engine/pages/create'
import type { MupdfModule } from '../../src/engine/engine'
import { modelToDocx } from '../../src/engine/export/docx'
import { modelToHtml } from '../../src/engine/export/html'
import { extractImages, pageImage, pagePixels } from '../../src/engine/export/images'
import { modelToMarkdown, NO_TEXT_PAGE } from '../../src/engine/export/markdown'
import { buildModel } from '../../src/engine/export/model'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { extractedNames, pageImageName, safeBase } from '../../src/shared/convert/convert'
import { fixture } from '../support/fixtures'
import { openPdf, saveForInterop } from '../spikes/helpers'

let mupdf: MupdfModule

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
  provideMupdf(mupdf)
})

const decode = (bytes: Uint8Array): { w: number; h: number; alpha: boolean } => {
  const im = new mupdf.Image(bytes)
  const pm = im.toPixmap()
  return { w: im.getWidth(), h: im.getHeight(), alpha: pm.getAlpha() === 1 || im.getMask() !== null }
}

describe('pages as images (M14)', () => {
  it('PNG and JPEG at a chosen resolution; pixels for WebP', () => {
    const page = openPdf(mupdf, fixture('simple').bytes()).loadPage(0)
    // Letter at 150 dpi: 1275 × 1650.
    expect(decode(pageImage(page, 'png', { dpi: 150, quality: 85 }))).toMatchObject({ w: 1275, h: 1650 })
    const jpg = pageImage(page, 'jpeg', { dpi: 72, quality: 60 })
    expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8])
    expect(decode(jpg)).toMatchObject({ w: 612, h: 792 })
    const px = pagePixels(page, 36)
    expect([px.width, px.height, px.rgba.length]).toEqual([306, 396, 306 * 396 * 4])
    expect(px.rgba[3]).toBe(255)
  })

  it('file names: padded page numbers, safe bases', () => {
    expect(pageImageName('report', 6, 120, 'png')).toBe('report-page-007.png')
    expect(pageImageName('report', 0, 9, 'webp')).toBe('report-page-1.webp')
    expect(safeBase('My: report?.pdf')).toBe('My_ report_')
    expect(safeBase('.pdf')).toBe('document')
    expect(
      extractedNames('b', [
        { page: 1, ext: 'jpg' },
        { page: 1, ext: 'png' },
        { page: 3, ext: 'jp2' }
      ])
    ).toEqual(['b-p1-1.jpg', 'b-p1-2.png', 'b-p3-1.jp2'])
  })
})

describe('embedded images (M14)', () => {
  it('a JPEG and a JPEG 2000 come out byte for byte', () => {
    const jpg = new Uint8Array(readFileSync(join(GENERATED_DIR, 'images', 'sample.jpg')))
    const jp2 = new Uint8Array(readFileSync(join(__dirname, '../fixtures/images/sample.jp2')))
    const pdf = imagesToPdf(
      [
        { kind: 'encoded', bytes: jpg },
        { kind: 'encoded', bytes: jp2 }
      ],
      { size: 'fit', margin: 0, autoOrient: false }
    )
    const r = extractImages(openPdf(mupdf, pdf))
    expect(r.images.map((i) => [i.page, i.ext])).toEqual([
      [1, 'jpg'],
      [2, 'jp2']
    ])
    expect(Buffer.from(r.images[0]?.bytes ?? []).equals(Buffer.from(jpg))).toBe(true)
    expect(Buffer.from(r.images[1]?.bytes ?? []).equals(Buffer.from(jp2))).toBe(true)
  })

  it('every image kind of the bloated fixture, each once; a soft mask as transparency', () => {
    const progress: number[] = []
    const r = extractImages(openPdf(mupdf, fixture('bloated').bytes()), (done) => progress.push(done))
    expect(progress).toEqual([1, 2])
    expect(r.failed).toBe(0)
    // Drawn on the pages: Photo, Cmyk, Indexed, Soft, Decoded, Bilevel, Stencil (page 1); PhotoCopy and the form's image (page 2).
    expect(r.images).toHaveLength(9)
    expect(r.images.every((i) => i.ext === 'png')).toBe(true)
    // Transparent: the soft-masked photo (300 × 300) and the stencil mask (black on transparent, 800 × 400).
    const withAlpha = r.images.filter((i) => decode(i.bytes).alpha).map((i) => decode(i.bytes))
    expect(withAlpha.map((d) => [d.w, d.h])).toEqual([
      [300, 300],
      [800, 400]
    ])
  })

  it('a document without images extracts nothing', () => {
    expect(extractImages(openPdf(mupdf, fixture('simple').bytes())).images).toEqual([])
  })
})

describe('Markdown, HTML and Word (M14)', () => {
  const model = (): ReturnType<typeof buildModel> =>
    buildModel(openPdf(mupdf, fixture('exportStructure').bytes()), { images: true })

  it('Markdown: title, heading levels, bold and italic, lists, a rule between pages, image marks', () => {
    const md = modelToMarkdown(
      buildModel(openPdf(mupdf, fixture('exportStructure').bytes()), { images: false }),
      'x'
    )
    for (const line of [
      '# Folio Export Test',
      '## Introduction',
      '### Details',
      '## Two columns',
      '- First item',
      '1. Numbered one',
      '2. Numbered two',
      '---'
    ])
      expect(md.split('\n'), line).toContain(line)
    expect(md).toContain('This example shows a hyphenated word')
    expect(md).toContain('**bold**')
    expect(md).toContain('*italic*')
    // A scan has no text: each page says so.
    const scan = modelToMarkdown(
      buildModel(openPdf(mupdf, fixture('scanned').bytes()), { images: false }),
      'Scan'
    )
    expect(scan.split(NO_TEXT_PAGE).length - 1).toBe(2)
  })

  it('HTML: one file, semantic, the image embedded, text escaped', () => {
    const html = modelToHtml(model(), 'x')
    expect(html).toContain('<title>Folio Export Test</title>')
    expect(html).toContain('<h2>Introduction</h2>')
    expect(html).toContain('<h3>Details</h3>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>italic</em>')
    expect(html).toContain('<ul><li>First item</li><li>Second item</li></ul>')
    expect(html).toContain('<ol><li>Numbered one</li><li>Numbered two</li></ol>')
    expect(html).toMatch(/<img src="data:image\/png;base64,[A-Za-z0-9+/=]+" width="160"/)
    expect(html).toContain('<hr class="page" data-page="2">')
    expect(modelToHtml({ title: 'a < b & "c"', blocks: [] }, 'x')).toContain(
      '<h1>a &lt; b &amp; &quot;c&quot;</h1>'
    )
  })

  it('Word: a package with the document, styles and the image', async () => {
    const docx = await modelToDocx(model(), 'x')
    saveForInterop('m14-structure.docx', docx)
    saveForInterop('m14-structure.html', new TextEncoder().encode(modelToHtml(model(), 'x')))
    saveForInterop('m14-structure.md', new TextEncoder().encode(modelToMarkdown(model(), 'x')))
    const text = new TextDecoder('latin1').decode(docx)
    expect(text.startsWith('PK')).toBe(true)
    for (const part of [
      '[Content_Types].xml',
      'word/document.xml',
      'word/styles.xml',
      'word/media/image1.png'
    ])
      expect(text, part).toContain(part)
  })
})
