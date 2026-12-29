import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function launch(files: string[] = []): Promise<void> {
  app = await launchApp({ args: files })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  if (files.length > 0) await expect(win.getByTestId('page-indicator')).toBeVisible()
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const dialog = () => win.getByTestId('merge-dialog')
const entries = () => dialog().getByTestId('merge-entry')

/** The active document's pages as text snippets: "O4" for "Organizer page 4", "S1"/"S2" for simple's pages. */
const pages = () =>
  win.evaluate(async () => {
    const t = window.__papertidyTest
    const id = t?.activeDoc() ?? ''
    const sizes = await t?.pageSizes(id)
    const n = sizes?.ok ? sizes.value.length : 0
    const out: string[] = Array<string>(n).fill('?')
    const mark = async (needle: string, label: string): Promise<void> => {
      const r = await t?.search(id, needle, 0, n)
      if (r?.ok) for (const hit of r.value) out[hit.page] = label
    }
    for (let k = 1; k <= 6; k++) await mark(`Organizer page ${k}`, `O${k}`)
    await mark('Hello Folio', 'S1')
    await mark('Second page', 'S2')
    return out
  })

test('merge files in the order shown, each with its own pages, into a new document', async () => {
  await launch()
  await menu('file-merge')
  await stubDialogs(app, { open: [fixture('organizer').path, fixture('simple').path] })
  await dialog().getByRole('button', { name: 'Add Files…' }).click()
  await expect(entries()).toHaveCount(2)
  await expect(entries().nth(0)).toContainText('organizer.pdf6 pages')
  await entries().nth(0).getByTestId('merge-ranges').fill('4-9')
  await expect(entries().nth(0)).toContainText('There is no page 9: the document has 6 pages.')
  await expect(dialog().getByRole('button', { name: 'Merge', exact: true })).toBeDisabled()
  await entries().nth(0).getByTestId('merge-ranges').fill('4-6')
  await dialog().getByRole('button', { name: 'Move simple.pdf up' }).click()
  await expect(entries().nth(0)).toContainText('simple.pdf')
  await dialog().getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(dialog()).toBeHidden()
  await expect(win.getByTestId('tab')).toHaveText(/Merged\.pdf/)
  await expect(win.getByTestId('tab').locator('span.italic')).toBeVisible()
  await expect.poll(pages).toEqual(['S1', 'S2', 'O4', 'O5', 'O6'])
  await win.getByRole('tab', { name: 'Bookmarks' }).click()
  await expect(win.getByTestId('outline')).toContainText('simple')
  await expect(win.getByTestId('outline')).toContainText('organizer')
})

test('a locked file needs its password before merging', async () => {
  await launch()
  await menu('file-merge')
  await stubDialogs(app, { open: [fixture('userPassword').path, fixture('notPdf').path] })
  await dialog().getByRole('button', { name: 'Add Files…' }).click()
  await expect(win.getByText('Can’t add “not-a-pdf.pdf”')).toBeVisible()
  await expect(entries()).toHaveCount(1)
  await expect(entries().nth(0)).toContainText('Locked')
  await expect(dialog().getByRole('button', { name: 'Merge', exact: true })).toBeDisabled()
  await entries().nth(0).getByTestId('merge-password').fill('wrong')
  await entries().nth(0).getByRole('button', { name: 'Unlock' }).click()
  await expect(entries().nth(0)).toContainText('That password is not correct.')
  await entries()
    .nth(0)
    .getByTestId('merge-password')
    .fill(fixture('userPassword').userPassword ?? '')
  await entries().nth(0).getByRole('button', { name: 'Unlock' }).click()
  const count = fixture('userPassword').pageCount
  await expect(entries().nth(0)).toContainText(`${count} page`)
  await dialog().getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(win.getByTestId('tab')).toHaveText(/Merged\.pdf/)
  await expect(win.getByTestId('page-indicator')).toHaveText(`1 / ${count}`)
})

test('interleave fronts and backs, the backs in reverse order', async () => {
  await launch()
  await menu('file-merge')
  await dialog().getByTestId('merge-mode-interleave').check()
  await stubDialogs(app, { open: [fixture('organizer').path, fixture('simple').path] })
  await dialog().getByRole('button', { name: 'Add Files…' }).click()
  await expect(entries().nth(0)).toContainText('Fronts')
  await expect(entries().nth(1)).toContainText('Backs')
  await dialog().getByTestId('merge-reverse').check()
  await dialog().getByRole('button', { name: 'Interleave' }).click()
  await expect(win.getByTestId('tab')).toHaveText(/Interleaved\.pdf/)
  await expect.poll(pages).toEqual(['O1', 'S2', 'O2', 'S1', 'O3', 'O4', 'O5', 'O6'])
})

test('the current document can be added, with its unsaved changes', async () => {
  await launch([fixture('organizer').path])
  await menu('doc-delete-pages')
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 5')
  await menu('file-merge')
  await dialog().getByRole('button', { name: 'Add the Current Document' }).click()
  await expect(entries().nth(0)).toContainText('organizer.pdf5 pages')
  await dialog().getByRole('button', { name: 'Add the Current Document' }).click()
  await dialog().getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(win.getByTestId('tab')).toHaveCount(2)
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 10')
})

test('images and Office documents join a merge as pages (M21)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'papertidy-e2e-merge-'))
  writeFileSync(join(dir, 'report.docx'), 'not really Word')
  app = await launchApp({ env: { PAPERTIDY_SOFFICE: join(__dirname, '../fixtures/fake-soffice.cjs') } })
  win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  await menu('file-merge')
  // A generated JPEG and a hand-made WebP (tests/fixtures/README.md).
  const jpg = join(__dirname, '../fixtures/generated/images/sample.jpg')
  const webp = join(__dirname, '../fixtures/images/sample.webp')
  await stubDialogs(app, { open: [fixture('simple').path, jpg, webp, join(dir, 'report.docx')] })
  await dialog().getByRole('button', { name: 'Add Files…' }).click()
  await expect(entries()).toHaveCount(4)
  await expect(entries().nth(1)).toContainText('sample.jpg1 page')
  await expect(entries().nth(2)).toContainText('sample.webp1 page')
  await expect(entries().nth(3)).toContainText('report.docx')
  await dialog().getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(dialog()).toBeHidden()
  await expect(win.getByTestId('tab')).toHaveText(/Merged\.pdf/)
  const count = async (): Promise<number> =>
    win.evaluate(async () => {
      const t = window.__papertidyTest
      const r = await t?.pageSizes(t.activeDoc() ?? '')
      return r?.ok ? r.value.length : 0
    })
  // simple.pdf's 2 pages, one per image, and the converted document's one.
  await expect.poll(count).toBe(5)
})
