import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, stubDialogs } from './launch'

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

/** "Organizer page N" → N, other pages 0. */
const order = () =>
  win.evaluate(async (id) => {
    const t = window.__papertidyTest
    const sizes = await t?.pageSizes(id)
    const n = sizes?.ok ? sizes.value.length : 0
    const out: number[] = Array<number>(n).fill(0)
    for (let k = 1; k <= 6; k++) {
      const r = await t?.search(id, `Organizer page ${k}`, 0, n)
      if (r?.ok) for (const hit of r.value) out[hit.page] = k
    }
    return out
  }, doc)

test('Insert Pages from File: chosen pages go where asked, as one undo step', async () => {
  await open('simple')
  await stubDialogs(app, { open: [fixture('organizer').path] })
  await menu('doc-insert-file')
  const dlg = win.getByTestId('insert-file-dialog')
  await expect(dlg).toContainText('From “organizer.pdf” (6 pages)')
  await dlg.getByTestId('source-pages').fill('9')
  await expect(dlg).toContainText('There is no page 9: the document has 6 pages.')
  await expect(dlg.getByRole('button', { name: 'Insert' })).toBeDisabled()
  await dlg.getByTestId('source-pages').fill('4, 1')
  await dlg.getByTestId('source-where').selectOption('end')
  await dlg.getByRole('button', { name: 'Insert' }).click()
  await expect(win.getByText('Inserted 2 pages from organizer.pdf')).toBeVisible()
  await expect.poll(order).toEqual([0, 0, 4, 1])
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)).toBe('Insert Pages')
  // The viewer shows the first inserted page.
  await expect(win.getByTestId('page-indicator')).toHaveText('3 / 4')
  // The source didn't become a recent file.
  const recent = await win.evaluate(() => window.papertidy.recent.list())
  expect(recent.map((r) => r.name)).not.toContain('organizer.pdf')
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+Z')
  await expect.poll(order).toEqual([0, 0])
})

test('a password-protected source asks for its password first', async () => {
  await open('organizer')
  await menu('doc-organize')
  await expect(win.getByTestId('organizer')).toBeVisible()
  await stubDialogs(app, { open: [fixture('userPassword').path] })
  await menu('doc-insert-file')
  const dlg = win.getByTestId('insert-file-dialog')
  await expect(dlg).toContainText('This file is password protected.')
  await dlg.getByTestId('source-password').fill('wrong')
  await dlg.getByRole('button', { name: 'Unlock' }).click()
  await expect(dlg).toContainText('That password is not correct.')
  await dlg.getByTestId('source-password').fill(fixture('userPassword').userPassword ?? '')
  await dlg.getByRole('button', { name: 'Unlock' }).click()
  await expect(dlg).toContainText('From “encrypted-user.pdf”')
  await dlg.getByTestId('source-where').selectOption('start')
  await dlg.getByRole('button', { name: 'Insert' }).click()
  const count = fixture('userPassword').pageCount
  await expect(win.getByTestId('organizer-status')).toHaveText(`${count} of ${6 + count} selected`)
  await expect.poll(order).toEqual([...Array<number>(count).fill(0), 1, 2, 3, 4, 5, 6])
})

test('a file that isn’t a PDF is refused with a message', async () => {
  await open('simple')
  await stubDialogs(app, { open: [fixture('notPdf').path] })
  await menu('doc-insert-file')
  await expect(win.getByText('Can’t insert pages from “not-a-pdf.pdf”')).toBeVisible()
  await expect(win.getByTestId('insert-file-dialog')).toBeHidden()
})

test('files dragged over the organizer show where they would go, and are not opened as tabs', async () => {
  await open('organizer')
  await menu('doc-organize')
  const grid = win.getByTestId('organizer-grid')
  await expect(grid).toBeVisible()
  const box = await win.locator('[data-testid="organizer-page"][data-page="2"]').boundingBox()
  if (!box) throw new Error('no cell')
  await win.evaluate(
    ({ x, y }) => {
      const dt = new DataTransfer()
      dt.items.add(new File(['%PDF-1.4'], 'made-in-js.pdf', { type: 'application/pdf' }))
      const grid = document.querySelector('[data-testid="organizer-grid"]')
      grid?.dispatchEvent(
        new DragEvent('dragover', { dataTransfer: dt, bubbles: true, clientX: x, clientY: y })
      )
    },
    { x: box.x + 4, y: box.y + box.height / 2 }
  )
  await expect(win.getByTestId('organizer-drop-marker')).toBeVisible()
  await win.evaluate(
    ({ x, y }) => {
      const dt = new DataTransfer()
      dt.items.add(new File(['%PDF-1.4'], 'made-in-js.pdf', { type: 'application/pdf' }))
      const grid = document.querySelector('[data-testid="organizer-grid"]')
      grid?.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, clientX: x, clientY: y }))
    },
    { x: box.x + 4, y: box.y + box.height / 2 }
  )
  // A File made in JS has no path on disk, so it can't be read; it goes to the organizer, not a new tab.
  await expect(win.getByText('Can’t insert “made-in-js.pdf”')).toBeVisible()
  await expect(win.getByTestId('organizer-drop-marker')).toBeHidden()
  await expect(win.getByRole('tab', { name: /made-in-js/ })).toHaveCount(0)
})
