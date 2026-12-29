import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Creating PDFs (M14): a new blank document, a PDF from images, and an
// image pasted as a new page.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function start(args: string[] = []): Promise<void> {
  app = await launchApp({ args })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

const active = () => win.evaluate(() => window.__papertidyTest?.activeDoc() ?? '')
const sizes = async (): Promise<[number, number][]> => {
  const id = await active()
  const r = await win.evaluate((d) => window.__papertidyTest?.pageSizes(d), id)
  return r?.ok ? r.value.map((s) => [Math.round(s.width), Math.round(s.height)]) : []
}

test('File > New Document: blank pages of a chosen size in a new tab', async () => {
  await start()
  await menu('file-new')
  const dlg = win.getByTestId('new-document-dialog')
  await dlg.getByTestId('new-document-size').selectOption('a4')
  await dlg.getByTestId('new-document-landscape').check()
  await dlg.getByTestId('new-document-count').fill('3')
  await dlg.getByTestId('new-document-create').click()
  await expect(win.getByRole('tab', { name: /Untitled\.pdf/ })).toBeVisible()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 3')
  expect(await sizes()).toEqual([
    [842, 595],
    [842, 595],
    [842, 595]
  ])
  await menu('file-new')
  await win.getByTestId('new-document-count').fill('0')
  await expect(win.getByTestId('new-document-create')).toBeDisabled()
})

test('File > Create PDF from Images: four formats (WebP too), reordered and one removed, on A4 turned to landscape', async () => {
  await start()
  const files = [
    join(GENERATED_DIR, 'images', 'exif-6.jpg'),
    join(GENERATED_DIR, 'images', 'sample.png'),
    join(__dirname, '../fixtures/images/sample.tif'),
    join(__dirname, '../fixtures/images/sample.webp'),
    join(GENERATED_DIR, 'images', 'sample.bmp')
  ]
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: paths })
  }, files)
  await menu('file-images-to-pdf')
  const dlg = win.getByTestId('images-dialog')
  const items = dlg.getByTestId('images-item')
  await expect(items).toHaveCount(5)
  await dlg.getByTestId('images-up-1').click()
  await expect(items.first()).toContainText('sample.png')
  await dlg.getByTestId('images-remove-4').click()
  await expect(items).toHaveCount(4)
  await dlg.getByTestId('images-size').selectOption('a4')
  await dlg.getByTestId('images-margin').selectOption('36')
  await expect(dlg.getByTestId('images-auto-orient')).toBeChecked()
  await dlg.getByTestId('images-create').click()
  await expect(dlg).toBeHidden()
  await expect(win.getByRole('tab', { name: /Images\.pdf/ })).toBeVisible()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 4')
  // Every image is landscape (the EXIF one once turned upright): every page too.
  expect(await sizes()).toEqual([
    [842, 595],
    [842, 595],
    [842, 595],
    [842, 595]
  ])
})

/**
 * Puts an image (or nothing) on the clipboard as PaperTidy's main process reads it. The OS
 * clipboard is stubbed: on the test machine it can be unavailable to Electron (M12, M14).
 */
async function clipboardImage(path: string | null): Promise<void> {
  const bytes = path === null ? null : Array.from(readFileSync(path))
  await app.evaluate(({ clipboard }, data) => {
    const items =
      data === null
        ? []
        : [
            {
              types: ['image/png'],
              getType: () => Promise.resolve(new Blob([new Uint8Array(data)], { type: 'image/png' }))
            }
          ]
    clipboard.read = (() => Promise.resolve(items)) as unknown as typeof clipboard.read
  }, bytes)
}

test('Edit > Paste Image as New Page: after the current page, one undo step; with nothing open, a new document', async () => {
  await start([fixture('simple').path])
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 2')
  const doc = await active()
  await clipboardImage(null)
  await menu('edit-paste-image-page')
  await expect(win.getByText('The clipboard has no image.')).toBeVisible()

  await clipboardImage(join(GENERATED_DIR, 'images', 'sample.png'))
  await menu('edit-paste-image-page')
  await expect(win.getByTestId('page-indicator')).toHaveText('2 / 3')
  // Fitted to the current page's size (Letter), turned for the landscape image.
  expect((await sizes())[1]).toEqual([792, 612])
  expect((await win.evaluate((id) => window.__papertidyTest?.edit(id), doc))?.undoLabel).toBe(
    'Paste Image as Page'
  )
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect(win.getByTestId('page-indicator')).toHaveText(/\/ 2$/)

  await menu('file-close-tab')
  await menu('edit-paste-image-page')
  await expect(win.getByRole('tab', { name: /Pasted image\.pdf/ })).toBeVisible()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 1')
})
