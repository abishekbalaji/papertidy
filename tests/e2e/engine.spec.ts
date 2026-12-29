import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { makePdf } from '../support/make-pdf'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let simple: string
let encrypted: string

test.beforeAll(async () => {
  const mupdf = await loadMupdf()
  simple = Buffer.from(makePdf(mupdf, [{ text: 'Hello Folio' }, { text: 'Page 2' }])).toString('base64')
  encrypted = Buffer.from(
    makePdf(mupdf, [{ text: 'x' }], 'encrypt=aes-256,user-password=pw,owner-password=own')
  ).toString('base64')
  app = await launchApp()
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
})

test.afterAll(async () => {
  await app.close()
})

/** Opens base64 bytes through the test hooks inside the renderer. */
async function openDoc(docId: string, b64: string, password?: string): Promise<unknown> {
  return win.evaluate(
    async ({ docId, b64, password }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer
      const hooks = window.__papertidyTest
      if (!hooks) throw new Error('no test hooks')
      return hooks.open(docId, bytes, password)
    },
    { docId, b64, password }
  )
}

test('MuPDF WASM loads in a view worker and renders a page (S1)', async () => {
  expect(await openDoc('a', simple)).toMatchObject({ ok: true, value: { pageCount: 2 } })
  const r = await win.evaluate(() => window.__papertidyTest?.render('a', 0, 2))
  expect(r).toMatchObject({ ok: true, value: { width: 1224, height: 1584 } })
})

test('each document gets its own worker (D-004)', async () => {
  await openDoc('b', simple)
  const stats = await win.evaluate(() => window.__papertidyTest?.stats())
  expect(stats?.workers).toBeGreaterThanOrEqual(2)
  expect(stats?.docsPerWorker.every((n) => n === 1)).toBe(true)
})

test('closing a document frees its worker', async () => {
  const before = await win.evaluate(() => window.__papertidyTest?.stats().workers ?? 0)
  await win.evaluate(() => {
    window.__papertidyTest?.close('b')
  })
  expect(await win.evaluate(() => window.__papertidyTest?.stats().workers)).toBe(before - 1)
})

test('encrypted documents need the right password', async () => {
  expect(await openDoc('e', encrypted)).toMatchObject({ ok: false, error: { code: 'PASSWORD_REQUIRED' } })
  expect(await openDoc('e', encrypted, 'wrong')).toMatchObject({
    ok: false,
    error: { code: 'WRONG_PASSWORD' }
  })
  expect(await openDoc('e', encrypted, 'pw')).toMatchObject({ ok: true, value: { authenticatedAs: 'user' } })
})

test('corrupt bytes give a readable error, not a crash', async () => {
  const junk = Buffer.from('%PDF-1.7\nthis is not really a pdf').toString('base64')
  const r = await openDoc('bad', junk)
  expect(r).toMatchObject({ ok: false, error: { code: 'CORRUPT' } })
  expect(await win.evaluate(() => window.__papertidyTest?.render('a', 1, 1))).toMatchObject({ ok: true })
})
