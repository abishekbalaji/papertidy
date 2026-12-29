import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { LAYER_BLOCKS } from '../../scripts/fixtures/structure'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// The layers panel (M16): Show changes what the page shows; Print is kept
// for printing; neither changes the file or makes it unsaved.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

/** The viewer's pixel at the centre of a layer's block. */
async function pixelOf(name: string): Promise<number[] | undefined> {
  const [x0, y0, x1, y1] = LAYER_BLOCKS[name] ?? [0, 0, 0, 0]
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const canvas = await win.getByTestId('viewer-canvas').boundingBox()
  const s = (((await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1) * 4) / 3
  const dpr = await win.evaluate(() => window.devicePixelRatio)
  const x = Math.round(((slot?.x ?? 0) + ((x0 + x1) / 2) * s - (canvas?.x ?? 0)) * dpr)
  const y = Math.round(((slot?.y ?? 0) + ((y0 + y1) / 2) * s - (canvas?.y ?? 0)) * dpr)
  return (await win.evaluate(({ x, y }) => window.__papertidyTest?.canvasPixel(x, y), { x, y }))?.slice(0, 3)
}

test('Show toggles a layer on the page; locked and usage-controlled layers can’t; nothing becomes unsaved', async () => {
  app = await launchApp({ args: [fixture('layers').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await win.getByRole('tab', { name: 'Layers', exact: true }).click()

  const layer = (name: string) => win.locator(`[data-testid="layer"][data-name="${name}"]`)
  await expect(win.getByTestId('layer')).toHaveCount(4)
  await expect(layer('Notes').getByTestId('layer-show')).not.toBeChecked()
  await expect(layer('Locked').getByTestId('layer-show')).toBeDisabled()
  await expect(layer('Print only').getByTestId('layer-show')).toBeDisabled()
  await expect(layer('Print only').getByTestId('layer-print')).toBeChecked()

  // Notes is off: white paper; on: its blue block.
  await expect.poll(() => pixelOf('Notes')).toEqual([255, 255, 255])
  await expect.poll(() => pixelOf('Base')).toEqual([255, 0, 0])
  await layer('Notes').getByTestId('layer-show').check()
  await expect.poll(() => pixelOf('Notes')).toEqual([0, 0, 255])
  await layer('Base').getByTestId('layer-show').uncheck()
  await expect.poll(() => pixelOf('Base')).toEqual([255, 255, 255])

  // Print is a setting for printing: the page doesn't change.
  await layer('Notes').getByTestId('layer-print').check()
  await expect(layer('Notes').getByTestId('layer-print')).toBeChecked()
  await expect.poll(() => pixelOf('Notes')).toEqual([0, 0, 255])

  // None of it is an edit.
  const state = await win.evaluate((id) => window.__papertidyTest?.edit(id), doc)
  expect(state).toMatchObject({ dirty: false, canUndo: false })
})

test('a document without layers says so', async () => {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.getByRole('tab', { name: 'Layers', exact: true }).click()
  await expect(win.getByTestId('layers-none')).toBeVisible()
})
