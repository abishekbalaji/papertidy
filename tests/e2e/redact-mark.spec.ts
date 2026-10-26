import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// Marking for redaction (M10): View > Redact; mark text, an area, pages.
// Marks are Redact annotations: listed, deletable, undoable; nothing removed yet.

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
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

async function at(page: number, line: number, char: number, edge: 'start' | 'center' | 'end' = 'center') {
  const get = () =>
    win.evaluate(
      ({ doc, page, line, char, edge }) => window.__folioTest?.charPoint(doc, page, line, char, edge) ?? null,
      { doc, page, line, char, edge }
    )
  await expect.poll(async () => (await get()) !== null).toBe(true)
  const p = await get()
  if (!p) throw new Error('no point')
  return p
}

async function drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 })
  await win.mouse.move(to.x, to.y, { steps: 4 })
  await win.mouse.up()
}

const marks = (page = 0) =>
  win.evaluate(
    async ({ id, page }) => {
      const r = await window.__folioTest?.pageAnnotations(id, page)
      return r?.ok ? r.value.filter((a) => a.type === 'Redact') : []
    },
    { id: doc, page }
  )
const edit = () => win.evaluate((id) => window.__folioTest?.edit(id), doc)

test('mark text by selecting it, and an area by dragging; each is one undo step; nothing is removed', async () => {
  await open('simple')
  await menu('view-redact')
  await expect(win.getByTestId('redact-toolbar')).toBeVisible()
  await expect(win.getByTestId('redact-tool-text')).toHaveAttribute('aria-pressed', 'true')
  // "Hello Folio": line 0.
  await drag(await at(0, 0, 0, 'start'), await at(0, 0, 10, 'end'))
  await expect.poll(async () => (await marks()).length).toBe(1)
  expect((await edit())?.undoLabel).toBe('Mark for Redaction')
  // The selection became the mark.
  await expect(win.getByTestId('selection-overlay')).toHaveCount(0)

  await win.getByTestId('redact-tool-area').click()
  const a = await at(0, 2, 0, 'start')
  await drag(a, { x: a.x + 150, y: a.y + 30 })
  await expect.poll(async () => (await marks()).length).toBe(2)
  // The text is still there until the marks are applied.
  const text = await win.evaluate(async (id) => {
    const r = await window.__folioTest?.search(id, 'Hello Folio', 0, 1)
    return r?.ok ? r.value.length : -1
  }, doc)
  expect(text).toBe(1)
  await win.evaluate((id) => window.__folioTest?.undo(id), doc)
  await expect.poll(async () => (await marks()).length).toBe(1)
})

test('Mark pages: the current page, or ranges; a bad range says why', async () => {
  await open('pages500')
  await menu('view-redact')
  await win.getByTestId('redact-mark-pages').click()
  const dlg = win.getByTestId('mark-pages-dialog')
  await dlg.getByTestId('mark-pages-ranges').fill('3-4, 600')
  await dlg.getByTestId('mark-pages-ok').click()
  await expect(dlg.getByTestId('mark-pages-error')).toContainText('no page 600')
  await dlg.getByTestId('mark-pages-ranges').fill('3-4, 10')
  await dlg.getByTestId('mark-pages-ok').click()
  await expect(dlg).toHaveCount(0)
  for (const p of [2, 3, 9]) await expect.poll(async () => (await marks(p)).length, `page ${p + 1}`).toBe(1)
  expect(await marks(0)).toEqual([])
  expect((await edit())?.undoLabel).toBe('Marks for Redaction')
  // A page mark covers the whole page.
  const [m] = await marks(2)
  const size = await win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageSizes(id)
    return r?.ok ? r.value[2] : null
  }, doc)
  expect(m?.rect.map(Math.round)).toEqual([0, 0, Math.round(size?.width ?? 0), Math.round(size?.height ?? 0)])
})

test('Redact closes the other editing toolbars, and they close it', async () => {
  await open('simple')
  await menu('view-edit-content')
  await expect(win.getByTestId('edit-content-toolbar')).toBeVisible()
  await menu('view-redact')
  await expect(win.getByTestId('redact-toolbar')).toBeVisible()
  await expect(win.getByTestId('edit-content-toolbar')).toHaveCount(0)
  await menu('view-comment-toolbar')
  await expect(win.getByTestId('redact-toolbar')).toHaveCount(0)
})
