import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { launchApp, makeTempDir } from './launch'

// M14 spikes in the app.
// S66: printToPDF from a hidden, sandboxed window with scripts off and the
// network blocked, for a local HTML file.
// S67: Chromium decodes and encodes WebP (MuPDF can't).

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

test('S66 a local HTML file to PDF: scripts don’t run, remote resources aren’t fetched, local ones are', async () => {
  const dir = makeTempDir('papertidy-e2e-html-')
  copyFileSync(join(GENERATED_DIR, 'images', 'sample.png'), join(dir, 'local.png'))
  writeFileSync(
    join(dir, 'page.html'),
    `<!doctype html><html><head><meta charset="utf-8"><title>Spike</title>
<style>body{font-family:sans-serif} h1{color:#036}</style></head>
<body><h1>Hello Folio</h1><p>Local image:</p><img src="local.png" width="160" height="80">
<img src="https://example.com/remote.png" width="10" height="10">
<script>document.body.insertAdjacentHTML('beforeend', '<p>SCRIPT RAN</p>')</script>
</body></html>`
  )
  app = await launchApp()
  win = await app.firstWindow()
  const r = await app.evaluate(
    async ({ BrowserWindow, session }, file) => {
      const ses = session.fromPartition(`papertidy-convert-${Date.now()}`)
      const blocked: string[] = []
      ses.webRequest.onBeforeRequest((details, cb) => {
        const ok = details.url.startsWith('file:')
        if (!ok) blocked.push(details.url)
        cb({ cancel: !ok })
      })
      const w = new BrowserWindow({
        show: false,
        webPreferences: {
          session: ses,
          javascript: false,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false
        }
      })
      try {
        await w.loadFile(file)
        const pdf = await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
        return { bytes: Array.from(pdf), blocked }
      } finally {
        w.destroy()
      }
    },
    join(dir, 'page.html')
  )
  mkdirSync(join(GENERATED_DIR, 'spikes'), { recursive: true })
  writeFileSync(join(GENERATED_DIR, 'spikes', 'm14-html.pdf'), new Uint8Array(r.bytes))
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const doc = mupdf.Document.openDocument(new Uint8Array(r.bytes), 'application/pdf').asPDF()
  const text = doc?.loadPage(0).toStructuredText('').asText() ?? ''
  process.stdout.write(
    `SPIKE S66 ${JSON.stringify({ bytes: r.bytes.length, blocked: r.blocked, text: text.slice(0, 60) })}\n`
  )
  expect(text).toContain('Hello Folio')
  expect(text).not.toContain('SCRIPT RAN')
  expect(r.blocked.some((u) => u.startsWith('https://example.com/'))).toBe(true)
  // The local image is drawn (an image XObject on the page).
  let images = 0
  doc
    ?.findPage(0)
    .get('Resources')
    .get('XObject')
    .forEach((x) => {
      if (x.get('Subtype').toString() === '/Image') images++
    })
  expect(images).toBeGreaterThan(0)
})

test('S67 Chromium decodes WebP to pixels and encodes pixels as WebP', async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  const webp = Array.from(readFileSync(join(__dirname, '../fixtures/images/sample.webp')))
  const r = await win.evaluate(async (bytes) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/webp' }))
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    const ctx = c.getContext('2d')
    if (!ctx) throw new Error('no 2d')
    ctx.drawImage(bmp, 0, 0)
    const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data
    const out = await c.convertToBlob({ type: 'image/webp', quality: 0.8 })
    const head = new Uint8Array(await out.arrayBuffer()).slice(0, 12)
    return {
      size: [bmp.width, bmp.height],
      topLeft: Array.from(px.slice(0, 4)),
      bottomRight: Array.from(px.slice(px.length - 4)),
      type: out.type,
      head: String.fromCharCode(...head.slice(0, 4)) + String.fromCharCode(...head.slice(8, 12))
    }
  }, webp)
  process.stdout.write(`SPIKE S67 ${JSON.stringify(r)}\n`)
  expect(r.size).toEqual([80, 40])
  expect(r.topLeft).toEqual([255, 0, 0, 255])
  expect(r.bottomRight).toEqual([255, 255, 255, 255])
  expect(r.type).toBe('image/webp')
  expect(r.head).toBe('RIFFWEBP')
})
