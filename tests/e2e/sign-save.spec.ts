import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

// Flatten on save (M7): by default the placed signatures become part of the
// page when saving, as an undoable step; the other annotations stay live.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-signsave-'), 'signed.pdf')
  copyFileSync(fixture(name).path, path)
  return path
}

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

/** Places a 200 × 50 pt signature centred on (300, 650) through the command bus. */
async function placeSignature(): Promise<void> {
  const r = await win.evaluate(
    (id) =>
      window.__papertidyTest?.run(id, {
        kind: 'addSignature',
        page: 0,
        signature: 'signature',
        payload: {
          type: 'strokes',
          width: 200,
          height: 50,
          strokes: [
            [
              [5, 45],
              [50, 5],
              [100, 45],
              [150, 5],
              [195, 45]
            ]
          ],
          color: [0, 0, 0.8],
          lineWidth: 3
        },
        center: [300, 650],
        width: 200,
        rotation: 0,
        author: 'Me'
      }),
    doc
  )
  expect(r?.ok).toBe(true)
}

const liveTypes = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.map((a) => (a.signature ? 'Signature' : a.type)) : []
  }, doc)

/** What a saved file holds: page 0's annotation types, PaperTidy signatures among them, and blue ink in the content. */
async function inspect(path: string): Promise<{ types: string[]; signatures: number; ink: number }> {
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const d = new mupdf.PDFDocument(new Uint8Array(readFileSync(path)))
  const page = d.loadPage(0)
  const annots = page.getAnnotations()
  const bbox = mupdf.Rect.transform(page.getBounds(), mupdf.Matrix.identity)
  const pm = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, bbox, false)
  pm.clear(255)
  const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, pm)
  page.runPageContents(dev, mupdf.Matrix.identity)
  dev.close()
  const px = pm.getPixels()
  const w = pm.getWidth()
  let ink = 0
  for (let y = 625; y < 675; y++)
    for (let x = 200; x < 400; x++) {
      const i = (y * w + x) * 3
      if ((px[i + 2] ?? 0) > 150 && (px[i] ?? 255) < 100) ink++
    }
  return {
    types: annots.map((a) => a.getType()),
    signatures: annots.filter((a) => a.getObject().get('FolioSig').isDictionary()).length,
    ink
  }
}

test('Save flattens the signature into the page, the other annotations stay; Ctrl+Z brings it back', async () => {
  const path = copyOf('annotated')
  await open(path)
  const before = await liveTypes()
  await placeSignature()
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  const file = await inspect(path)
  expect(file.signatures).toBe(0)
  expect(file.types).toEqual(before)
  expect(file.ink).toBeGreaterThan(300)
  expect(await liveTypes()).toEqual(before)
  expect(await edit()).toMatchObject({ undoLabel: 'Flatten Signatures' })
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(liveTypes).toEqual([...before, 'Signature'])
  expect((await edit())?.dirty).toBe(true)
})

test('with the preference off, the saved file keeps the signature as a stamp', async () => {
  const path = copyOf('simple')
  await open(path)
  await menu('edit-preferences')
  await win.getByTestId('pref-flatten-signatures').uncheck()
  await win.getByTestId('pref-save').click()
  await expect(win.getByTestId('preferences-dialog')).toHaveCount(0)
  await placeSignature()
  await menu('file-save')
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
  const file = await inspect(path)
  expect(file).toMatchObject({ signatures: 1, types: ['Stamp'] })
  // Not in the page content: only the annotation draws it.
  expect(file.ink).toBe(0)
  expect(await edit()).toMatchObject({ undoLabel: 'Add Signature' })
})

test('Save a Copy flattens the copy only; Flatten in the toolbar does it now', async () => {
  const path = copyOf('simple')
  await open(path)
  await placeSignature()
  const copy = join(makeTempDir('papertidy-signcopy-'), 'copy.pdf')
  await stubDialogs(app, { save: copy })
  await menu('file-save-copy')
  await expect.poll(async () => (await inspect(copy).catch(() => null))?.ink ?? 0).toBeGreaterThan(300)
  expect((await inspect(copy)).signatures).toBe(0)
  // The open document still has its signature, unsaved.
  expect(await liveTypes()).toEqual(['Signature'])
  expect(await edit()).toMatchObject({ dirty: true, undoLabel: 'Add Signature' })

  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-fill-sign')?.click as () => void)()
  })
  await win.getByTestId('flatten-signatures').click()
  await expect.poll(liveTypes).toEqual([])
  // The Undo label follows a moment after the flattened document is loaded.
  await expect.poll(edit).toMatchObject({ undoLabel: 'Flatten Signatures' })
})
