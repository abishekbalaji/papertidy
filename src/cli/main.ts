import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Tesseract from 'tesseract.js'
import { asset, BUILT, cliMupdf, HERE } from './runtime'

// Spike S77/S78 entry, replaced by the real CLI in slice 3.
async function main(): Promise<void> {
  const [cmd, file] = process.argv.slice(2)
  if (!cmd || !file) {
    process.stderr.write('usage: folio pages|ocr <file>\n')
    process.exit(2)
  }
  const mupdf = await cliMupdf()
  const doc = mupdf.Document.openDocument(readFileSync(file), 'application/pdf')
  if (cmd === 'pages') {
    process.stdout.write(`pages ${doc.countPages()}\n`)
    return
  }
  const page = doc.loadPage(0)
  const pm = page.toPixmap(mupdf.Matrix.scale(300 / 72, 300 / 72), mupdf.ColorSpace.DeviceGray, false, true)
  const png = Buffer.from(pm.asPNG())
  const worker = await Tesseract.createWorker(['eng'], Tesseract.OEM.LSTM_ONLY, {
    ...(BUILT ? { workerPath: join(HERE, 'tesseract-worker.cjs') } : {}),
    langPath: asset('lang', join('node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int')),
    cacheMethod: 'none',
    gzip: true
  })
  const r = await worker.recognize(png, { pdfTextOnly: true }, { text: true, pdf: true })
  await worker.terminate()
  process.stdout.write(
    `text ${r.data.text.slice(0, 60).replace(/\n/g, ' | ')} pdf ${r.data.pdf?.length ?? 0}\n`
  )
}

void main()
