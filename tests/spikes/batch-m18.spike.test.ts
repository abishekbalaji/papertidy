import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import Tesseract from 'tesseract.js'
import { beforeAll, describe, expect, it } from 'vitest'
import type { MupdfModule } from '../../src/engine/engine'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'

// M18 spike S76: tesseract.js in plain Node (the CLI's OCR), with the
// bundled models read from local files (no network: rule 7), recognizing a
// 300 dpi page and giving the PDF that carries the text-layer font.
// S77 (the CLI bundle under node) and S78 (the packaged runtime) are in
// tests/cli/.

let mupdf: MupdfModule
const log = (...a: unknown[]): void => {
  process.stdout.write(`SPIKE ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`)
}

beforeAll(async () => {
  mupdf = await loadMupdf()
  mupdf.setLog(null)
})

const root = join(__dirname, '..', '..', 'node_modules')
const langDir = join(root, '@tesseract.js-data', 'eng', '4.0.0_best_int')

describe('M18 spike S76', () => {
  it('tesseract.js in Node: local model, no network, words and the PDF', async () => {
    const doc = mupdf.Document.openDocument(fixture('scan300').bytes(), 'application/pdf')
    const page = doc.loadPage(0)
    // The scan is already 300 dpi: render at its own resolution, grey.
    const pm = page.toPixmap(mupdf.Matrix.scale(300 / 72, 300 / 72), mupdf.ColorSpace.DeviceGray, false, true)
    const png = Buffer.from(pm.asPNG())
    pm.destroy()
    page.destroy()
    doc.destroy()

    // Any attempt at the network fails the spike.
    const fetched: string[] = []
    const realFetch = globalThis.fetch
    globalThis.fetch = (input: Parameters<typeof fetch>[0]) => {
      fetched.push(input instanceof Request ? input.url : input instanceof URL ? input.href : input)
      return Promise.reject(new Error('network'))
    }
    const coreDir = dirname(
      createRequire(join(root, 'tesseract.js', 'package.json')).resolve('tesseract.js-core/package.json')
    )
    log('core dir', coreDir)
    const t = Date.now()
    const worker = await Tesseract.createWorker(['eng'], Tesseract.OEM.LSTM_ONLY, {
      langPath: langDir,
      cacheMethod: 'none',
      gzip: true
    })
    try {
      await worker.setParameters({ user_defined_dpi: '300' })
      const r = await worker.recognize(png, { pdfTextOnly: true }, { blocks: true, text: true, pdf: true })
      log(
        'ms',
        Date.now() - t,
        'confidence',
        Math.round(r.data.confidence),
        'pdf bytes',
        r.data.pdf?.length ?? 0
      )
      log('text', r.data.text.slice(0, 120).replace(/\n/g, ' | '))
      expect(r.data.text.length).toBeGreaterThan(20)
      expect(r.data.pdf?.length ?? 0).toBeGreaterThan(1000)
      expect(fetched).toEqual([])
    } finally {
      await worker.terminate()
      globalThis.fetch = realFetch
    }
  }, 120_000)
})
