import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await expect(win.locator('[data-testid="annot"]').first()).toBeAttached()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

type A = { id: number; type: string; rect: readonly [number, number, number, number] }
const annots = (): Promise<A[]> =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

async function pixelAt(x: number, y: number): Promise<number[] | undefined> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const canvas = await win.getByTestId('viewer-canvas').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const dpr = await win.evaluate(() => window.devicePixelRatio)
  const s = (zoom * 4) / 3
  const px = Math.round(((slot?.x ?? 0) + x * s - (canvas?.x ?? 0)) * dpr)
  const py = Math.round(((slot?.y ?? 0) + y * s - (canvas?.y ?? 0)) * dpr)
  return (
    await win.evaluate(({ x, y }) => window.__papertidyTest?.canvasPixel(x, y), { x: px, y: py })
  )?.slice(0, 3)
}

test('Flatten All: annotations become part of the page (still visible), none left to edit; undo restores them', async () => {
  await open('foreignAnnots')
  const square = (await annots()).find((a) => a.type === 'Square')
  if (!square) throw new Error('fixture')
  await menu('doc-flatten-all')
  await expect(win.getByText('Flattened 7 annotations. Undo restores them.')).toBeVisible()
  expect(await annots()).toEqual([])
  expect(await edit()).toMatchObject({ undoLabel: 'Flatten Annotations', dirty: true })
  await expect.poll(() => pixelAt(square.rect[0] + 20, square.rect[1] + 20)).toEqual([255, 0, 255])

  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => (await annots()).length).toBe(9)
})

test('Flatten Selected flattens only the selection', async () => {
  await open('annotated')
  const stamp = (await annots()).find((a) => a.type === 'Stamp')
  if (!stamp) throw new Error('fixture')
  await menu('doc-flatten-selected')
  await expect(win.getByText('Select the annotations to flatten first.')).toBeVisible()

  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  await win.mouse.click(
    (slot?.x ?? 0) + ((stamp.rect[0] + stamp.rect[2]) / 2) * s,
    (slot?.y ?? 0) + ((stamp.rect[1] + stamp.rect[3]) / 2) * s
  )
  await menu('doc-flatten-selected')
  await expect(win.getByText('Flattened 1 annotation. Undo restores them.')).toBeVisible()
  const left = await annots()
  expect(left).toHaveLength(6)
  expect(left.some((a) => a.type === 'Stamp')).toBe(false)
})
