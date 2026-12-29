import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, PACKAGED_APP } from './launch'

// Fonts for added content (M8): bundled Noto from the app's origin, system
// fonts listed and read through main, which reads only files from its scan.

let app: ElectronApplication
let win: Page

test.beforeAll(async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
})

test.afterAll(async () => {
  await app.close()
})

test('bundled fonts load from the app under the CSP', { tag: '@smoke' }, async () => {
  for (const id of ['noto-sans', 'noto-serif-bold-italic', 'noto-sans-mono'] as const) {
    const r = await win.evaluate((i) => window.__papertidyTest?.fontBytes({ kind: 'bundled', id: i }), id)
    expect(r?.length, id).toBeGreaterThan(300_000)
    expect(r?.head, id).toEqual([0, 1, 0, 0])
  }
  expect(
    await win.evaluate(() => window.__papertidyTest?.fontBytes({ kind: 'standard', name: 'Helvetica' }))
  ).toBeNull()
})

test('S39: system fonts are listed, and only listed, embeddable ones can be read', async () => {
  const t0 = Date.now()
  const faces = await win.evaluate(() => window.papertidy.fonts.system())
  console.log(`[S39:${PACKAGED_APP ? 'packaged' : 'built'}] ${faces.length} faces in ${Date.now() - t0} ms`)
  if (process.platform === 'win32') expect(faces.some((f) => f.family === 'Arial')).toBe(true)
  const ok = faces.find((f) => f.embeddable && f.path.toLowerCase().endsWith('.ttf'))
  if (ok) {
    const head = await win.evaluate(
      async (p) => [...new Uint8Array(await window.papertidy.fonts.read(p)).subarray(0, 4)],
      ok.path
    )
    expect(head).toEqual([0, 1, 0, 0])
  }
  const refused = await win.evaluate(
    (p) =>
      window.papertidy.fonts.read(p).then(
        () => 'read',
        () => 'refused'
      ),
    fixture('simple').path
  )
  expect(refused).toBe('refused')
  const locked = faces.find((f) => !f.embeddable)
  if (locked) {
    const r = await win.evaluate(
      (p) =>
        window.papertidy.fonts.read(p).then(
          () => 'read',
          () => 'refused'
        ),
      locked.path
    )
    expect(r).toBe('refused')
  }
})
