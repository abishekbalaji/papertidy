import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)
const hits = (needle: string, page: number) =>
  win.evaluate(
    async ({ id, needle, page }) => {
      const r = await window.__papertidyTest?.search(id, needle, page, page + 1)
      return r?.ok ? r.value.length : -1
    },
    { id: doc, needle, page }
  )

test('Page Numbers: "Page 1 of 2" at the foot of every page, as text', async () => {
  await open()
  await menu('doc-add-page-numbers')
  const dlg = win.getByTestId('header-footer-dialog')
  await expect(dlg).toBeVisible()
  await expect(win.getByTestId('hf-footerCenter')).toHaveValue('Page {page} of {total}')
  await expect(win.getByTestId('hf-preview')).toContainText('Page 1 of 2')
  await win.getByTestId('hf-save').click()
  await expect(dlg).toBeHidden()
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Add Page Numbers')
  await expect.poll(() => hits('Page 1 of 2', 0)).toBe(1)
  expect(await hits('Page 2 of 2', 1)).toBe(1)
})

test('a header with a token, from page 2 numbered from 5; removed again', async () => {
  await open()
  await menu('doc-add-header-footer')
  await win.getByTestId('hf-headerLeft').fill('Contract ')
  await win.getByTestId('hf-token-filename').click()
  await expect(win.getByTestId('hf-headerLeft')).toHaveValue('Contract {filename}')
  await win.getByTestId('hf-footerRight').fill('{page}')
  await win.getByTestId('hf-pages').fill('2')
  await win.getByTestId('hf-start').fill('5')
  await win.getByTestId('hf-save').click()
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Add Header & Footer')
  await expect.poll(() => hits('Contract simple.pdf', 1)).toBe(1)
  expect(await hits('Contract simple.pdf', 0)).toBe(0)
  await menu('doc-remove-header-footer')
  await expect.poll(async () => (await edit())?.undoLabel).toBe('Remove Headers & Footers')
  await expect.poll(() => hits('Contract simple.pdf', 1)).toBe(0)
})
