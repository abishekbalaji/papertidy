import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubMessageBox } from './launch'

// Images out of a PDF (M14): pages as PNG, JPEG or WebP into a folder,
// and the images a document holds.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

/** The next folder chooser answers `dir`. */
async function folder(dir: string): Promise<void> {
  await app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] })
  }, dir)
}

test('pages as WebP (chosen pages) and PNG (all); a second export asks before replacing', async () => {
  const dir = makeTempDir('papertidy-e2e-page-images-')
  await open('properties')
  await folder(dir)
  await menu('file-export-page-images')
  const dlg = win.getByTestId('export-images-dialog')
  await dlg.getByTestId('export-images-webp').check()
  await dlg.getByTestId('export-images-dpi').selectOption('72')
  await dlg.getByTestId('export-images-range').fill('1, 3')
  await dlg.getByTestId('export-images-go').click()
  await expect(win.getByText(/Saved 2 images in/)).toBeVisible({ timeout: 30_000 })
  expect(readdirSync(dir).sort()).toEqual(['properties-page-1.webp', 'properties-page-3.webp'])
  const webp = readFileSync(join(dir, 'properties-page-1.webp'))
  expect(webp.subarray(0, 4).toString('latin1') + webp.subarray(8, 12).toString('latin1')).toBe('RIFFWEBP')

  await folder(dir)
  await menu('file-export-page-images')
  await win.getByTestId('export-images-png').check()
  await win.getByTestId('export-images-go').click()
  await expect(win.getByText(/Saved 4 images in/)).toBeVisible({ timeout: 30_000 })
  const pngs = readdirSync(dir).filter((f) => f.endsWith('.png'))
  expect(pngs).toHaveLength(4)
  expect(readFileSync(join(dir, 'properties-page-4.png')).subarray(1, 4).toString('latin1')).toBe('PNG')

  // The same again: PaperTidy asks before replacing; Cancel writes nothing.
  await stubMessageBox(app, 1)
  await folder(dir)
  await menu('file-export-page-images')
  await win.getByTestId('export-images-png').check()
  await win.getByTestId('export-images-go').click()
  await expect.poll(async () => (await shownMessages(app)).length).toBe(1)
  await expect(win.getByText('Nothing was saved.')).toBeVisible()
})

test('a page range the document doesn’t have is explained', async () => {
  await open('simple')
  await menu('file-export-page-images')
  await win.getByTestId('export-images-range').fill('5')
  await expect(win.getByTestId('export-images-problem')).toContainText('There is no page 5')
  await expect(win.getByTestId('export-images-go')).toBeDisabled()
})

test('embedded images: each image once, original format where possible; a document without any says so', async () => {
  const dir = makeTempDir('papertidy-e2e-embedded-')
  await open('bloated')
  await folder(dir)
  await menu('file-export-embedded-images')
  await expect(win.getByText(/Saved 9 images in/)).toBeVisible({ timeout: 30_000 })
  const files = readdirSync(dir).sort()
  expect(files).toHaveLength(9)
  expect(files.filter((f) => f.startsWith('bloated-p1-'))).toHaveLength(7)
  expect(files.filter((f) => f.startsWith('bloated-p2-'))).toHaveLength(2)
  await app.close()

  await open('simple')
  await folder(makeTempDir('papertidy-e2e-embedded-none-'))
  await menu('file-export-embedded-images')
  await expect(win.getByText('This document has no images.')).toBeVisible()
})
