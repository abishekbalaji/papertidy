import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// S53 (M11): Tesseract runs in PaperTidy's renderer from PaperTidy's own files,
// under the strict CSP, with several workers; nothing is fetched elsewhere.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function scanPng(): Promise<number[]> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const doc = mupdf.Document.openDocument(fixture('scan300').bytes(), 'application/pdf')
  const s = 300 / 72
  const pm = doc.loadPage(0).toPixmap(mupdf.Matrix.scale(s, s), mupdf.ColorSpace.DeviceGray, false, false)
  return Array.from(pm.asPNG())
}

test('S53 Tesseract in the renderer: local worker, core and English model; two workers; only PaperTidy’s own origin', async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  const requests: string[] = []
  win.on('request', (r) => requests.push(r.url()))
  const png = await scanPng()
  const r = await win.evaluate(async (bytes) => {
    const b = new Uint8Array(bytes).buffer
    return window.__papertidyTest?.ocrPngs([b, b.slice(0)], 2)
  }, png)
  process.stdout.write(
    `SPIKE S53 ${JSON.stringify({ size: r?.size, ms: Math.round(r?.ms ?? 0), confidences: r?.confidences })}\n`
  )
  expect(r?.size).toBe(2)
  for (const t of r?.texts ?? []) {
    expect(t).toContain('Quarterly report for the north region')
    expect(t).toContain('Contact the finance team for details')
  }
  // Every file came from PaperTidy itself (no CDN, rule 7).
  const outside = requests.filter(
    (u) => !u.startsWith('papertidy://') && !u.startsWith('blob:') && !u.startsWith('data:')
  )
  expect(outside).toEqual([])
  expect(requests.some((u) => u.includes('/tesseract/lang/eng.traineddata.gz'))).toBe(true)
})
