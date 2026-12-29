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
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

/** Page sizes in whole points. */
const sizes = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageSizes(id)
    return r?.ok ? r.value.map((s) => [Math.round(s.width), Math.round(s.height)]) : []
  }, doc)

const undoLabel = () => win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)
const dialog = () => win.getByTestId('crop-dialog')

test('crop the current page by margins; Remove Crop shows it all again', async () => {
  await open('simple')
  await menu('doc-crop')
  await dialog().getByRole('combobox', { name: 'Unit' }).selectOption('pt')
  await dialog().getByTestId('crop-top').fill('72')
  await dialog().getByTestId('crop-left').fill('36')
  await dialog().getByRole('button', { name: 'Crop', exact: true }).click()
  await expect.poll(sizes).toEqual([
    [576, 720],
    [612, 792]
  ])
  expect(await undoLabel()).toBe('Crop Page')
  await menu('doc-crop')
  await dialog().getByTestId('crop-scope').selectOption('all')
  await dialog().getByRole('button', { name: 'Remove Crop' }).click()
  await expect.poll(sizes).toEqual([
    [612, 792],
    [612, 792]
  ])
  expect(await undoLabel()).toBe('Remove Crop')
})

test('all, odd and even pages; margins that leave nothing are refused', async () => {
  await open('organizer')
  await menu('doc-crop')
  await dialog().getByRole('combobox', { name: 'Unit' }).selectOption('pt')
  await dialog().getByTestId('crop-bottom').fill('800')
  await expect(dialog()).toContainText('The margins leave nothing of page 1.')
  await expect(dialog().getByRole('button', { name: 'Crop', exact: true })).toBeDisabled()
  await dialog().getByTestId('crop-bottom').fill('92')
  await dialog().getByTestId('crop-scope').selectOption('even')
  await dialog().getByRole('button', { name: 'Crop', exact: true }).click()
  await expect.poll(sizes).toEqual([
    [612, 792],
    [612, 700],
    [612, 792],
    [612, 700],
    [612, 792],
    [612, 700]
  ])
  await expect.poll(undoLabel).toBe('Crop Pages')
})

test('Remove White Margins crops each page to its content, as one undo step', async () => {
  await open('organizer')
  await menu('doc-organize')
  await win.getByTestId('organizer-grid').press('Control+A')
  await win.getByRole('button', { name: 'Crop pages…' }).click()
  await dialog().getByRole('button', { name: 'Remove White Margins' }).click()
  await expect.poll(async () => (await sizes()).every(([w = 0, h = 0]) => w < 612 && h < 400)).toBe(true)
  expect(await undoLabel()).toBe('Crop Pages')
  await win.getByTestId('organizer-grid').press('Control+Z')
  await expect.poll(async () => (await sizes()).every(([w, h]) => w === 612 && h === 792)).toBe(true)
})

test('draw a crop box on the page', async () => {
  await open('simple')
  await menu('doc-crop')
  await dialog().getByRole('button', { name: 'Draw on the Page' }).click()
  await expect(dialog()).toBeHidden()
  const slot = await win.getByTestId('page-slot').first().boundingBox()
  if (!slot) throw new Error('no page')
  // From a quarter to three quarters of the page, each way.
  await win.mouse.move(slot.x + slot.width * 0.25, slot.y + slot.height * 0.25)
  await win.mouse.down()
  await win.mouse.move(slot.x + slot.width * 0.75, slot.y + slot.height * 0.75, { steps: 6 })
  await win.mouse.up()
  await expect(dialog()).toBeVisible()
  await expect(dialog().getByTestId('crop-scope')).toHaveValue('pages')
  expect(Number(await dialog().getByTestId('crop-top').inputValue())).toBeGreaterThan(60)
  await dialog().getByRole('button', { name: 'Crop', exact: true }).click()
  await expect.poll(async () => (await sizes())[0]).toEqual([306, 396])
  // No annotation was made while drawing.
  const annots = await win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(annots).toBe(0)
})
