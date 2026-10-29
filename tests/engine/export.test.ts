import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { provideMupdf } from '../../src/engine/annotations'
import { imagesToPdf } from '../../src/engine/create'
import type { MupdfModule } from '../../src/engine/engine'
import { extractImages, pageImage, pagePixels } from '../../src/engine/export/images'
import { loadMupdf } from '../../src/engine/load-mupdf'
import { extractedNames, pageImageName, safeBase } from '../../src/shared/convert'
import { fixture } from '../support/fixtures'
import { openPdf } from '../spikes/helpers'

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
