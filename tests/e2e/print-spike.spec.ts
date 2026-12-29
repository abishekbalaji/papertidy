import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type * as Mupdf from 'mupdf'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// M17 spike S75: sheets of SVG pages through Chromium's print pipeline
// (printToPDF stands in for a printer; print() shares the pipeline).
// - Does the output stay vector (no images) for text pages?
// - Are sheets the paper size, with fit / auto-rotate / center right?
// - What does a CSS grayscale filter do (vector or rasterized)?
// - Time for 100 pages.

const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

function svgOf(mupdf: typeof Mupdf, page: Mupdf.Page): string {
  const buf = new mupdf.Buffer()
  const w = new mupdf.DocumentWriter(buf, 'svg', 'text=path')
  const dev = w.beginPage(page.getBounds())
  page.run(dev, mupdf.Matrix.identity)
  w.endPage()
  w.close()
  return buf.asString()
}

/** A Letter sheet per page, fitted inside a 0.25 in margin, auto-rotated and centred. */
function sheetsHtml(sizes: { w: number; h: number }[], filter: string): string {
  const W = 612
  const H = 792
  const m = 18
  const sheets = sizes.map(({ w, h }, i) => {
    const rotate = w > h
    const [rw, rh] = rotate ? [h, w] : [w, h]
    const s = Math.min((W - 2 * m) / rw, (H - 2 * m) / rh)
    const x = (W - rw * s) / 2
    const y = (H - rh * s) / 2
    const t = rotate
      ? `translate(${x + rw * s}pt, ${y}pt) rotate(90deg) scale(${s})`
      : `translate(${x}pt, ${y}pt) scale(${s})`
    return `<div class="sheet"><img src="p${i}.svg" style="width:${w}pt;height:${h}pt;transform:${t}"></div>`
  })
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: 8.5in 11in; margin: 0 }
html, body { margin: 0; padding: 0 }
.sheet { position: relative; width: 8.5in; height: 11in; overflow: hidden; break-after: page; ${filter} }
.sheet:last-child { break-after: auto }
.sheet img { position: absolute; left: 0; top: 0; transform-origin: 0 0 }
</style></head><body>${sheets.join('')}</body></html>`
}

test('S75 SVG sheets print as vector, on the paper, laid out as asked', async () => {
  test.setTimeout(180_000)
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const dir = makeTempDir('papertidy-print-spike-')
  const write = (name: string, bytes: Uint8Array): { pages: number; images: number; sizes: number[][] } => {
    writeFileSync(join(dir, name), bytes)
    const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
    const sizes: number[][] = []
    for (let i = 0; i < doc.countPages(); i++) {
      const b = doc.loadPage(i).getBounds()
      sizes.push([Math.round(b[2] - b[0]), Math.round(b[3] - b[1])])
    }
    const images = (
      Buffer.from(bytes)
        .toString('latin1')
        .match(/\/Subtype\s*\/Image/g) ?? []
    ).length
    const r = { pages: doc.countPages(), images, sizes }
    doc.destroy()
    return r
  }

  // The mixed fixture: Letter portrait, A4 landscape, a small card.
  const src = mupdf.Document.openDocument(fixture('printMix').bytes(), 'application/pdf')
  const sizes: { w: number; h: number }[] = []
  for (let i = 0; i < src.countPages(); i++) {
    const p = src.loadPage(i)
    const [x0, y0, x1, y1] = p.getBounds()
    sizes.push({ w: x1 - x0, h: y1 - y0 })
    writeFileSync(join(dir, `p${i}.svg`), svgOf(mupdf, p))
  }
  writeFileSync(join(dir, 'sheets.html'), sheetsHtml(sizes, ''))
  writeFileSync(join(dir, 'gray.html'), sheetsHtml(sizes, 'filter: grayscale(1);'))

  const app = await launchApp()
  await app.firstWindow()
  const print = (html: string): Promise<number[]> =>
    app.evaluate(async ({ BrowserWindow }, file) => {
      const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
      try {
        await win.loadFile(file)
        const pdf = await win.webContents.printToPDF({
          pageSize: 'Letter',
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          printBackground: true,
          preferCSSPageSize: true
        })
        return [...pdf]
      } finally {
        win.destroy()
      }
    }, html)

  const out = write('mix.pdf', new Uint8Array(await print(join(dir, 'sheets.html'))))
  log('mix', out)
  expect(out.pages).toBe(3)
  expect(out.sizes).toEqual([
    [612, 792],
    [612, 792],
    [612, 792]
  ])
  // Text as outlines: still vector, no images.
  expect(out.images).toBe(0)

  // The landscape page turned onto the portrait sheet: its ink is tall, not wide.
  const doc = mupdf.Document.openDocument(readFileSync(join(dir, 'mix.pdf')), 'application/pdf')
  const pm = doc.loadPage(1).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceGray, false, true)
  const px = pm.getPixels()
  let [x0, y0, x1, y1] = [9999, 9999, -1, -1]
  for (let y = 0; y < pm.getHeight(); y++)
    for (let x = 0; x < pm.getWidth(); x++)
      if ((px[y * pm.getWidth() + x] ?? 255) < 128) {
        x0 = Math.min(x0, x)
        y0 = Math.min(y0, y)
        x1 = Math.max(x1, x)
        y1 = Math.max(y1, y)
      }
  log('landscape page ink on the sheet', [x0, y0, x1, y1])
  // Its one line of text, turned clockwise, runs top to bottom near the right edge.
  expect(y1 - y0).toBeGreaterThan(x1 - x0)
  expect(x0).toBeGreaterThan(306)
  pm.destroy()
  doc.destroy()

  const gray = write('gray.pdf', new Uint8Array(await print(join(dir, 'gray.html'))))
  log('css grayscale', gray)

  // 100 pages: SVG making plus printing.
  const many = mupdf.Document.openDocument(fixture('pages500').bytes(), 'application/pdf')
  const big = join(dir, 'big')
  mkdirSync(big)
  let t = Date.now()
  const bigSizes: { w: number; h: number }[] = []
  for (let i = 0; i < 100; i++) {
    const p = many.loadPage(i)
    writeFileSync(join(big, `p${i}.svg`), svgOf(mupdf, p))
    bigSizes.push({ w: 612, h: 792 })
  }
  const svgMs = Date.now() - t
  writeFileSync(join(big, 'sheets.html'), sheetsHtml(bigSizes, ''))
  t = Date.now()
  const bigOut = write('big.pdf', new Uint8Array(await print(join(big, 'sheets.html'))))
  log('100 pages', { svgMs, printMs: Date.now() - t, pages: bigOut.pages, images: bigOut.images })
  expect(bigOut.pages).toBe(100)
  await app.close()
})
