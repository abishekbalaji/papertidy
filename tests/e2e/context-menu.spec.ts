import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// M21: right-click menus on text, annotations, the page, thumbnails and tabs.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(names: string[]): Promise<string> {
  app = await launchApp({ args: names.map((n) => fixture(n).path) })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  return (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

const pageMenu = () => win.getByTestId('page-context-menu')
const box = (doc: string, page = 0) =>
  win.evaluate(([id, p]) => window.__papertidyTest?.viewer(id)?.pageBoxes[p], [doc, page] as const)

test('on selected text: Copy, and the markup and find items', async () => {
  await open(['textFeatures'])
  await win.getByTestId('viewer-scroll').focus()
  await menu('edit-select-all')
  await expect(win.getByTestId('selection-overlay').first()).toBeVisible()
  await win
    .getByTestId('page-slot')
    .first()
    .click({ button: 'right', position: { x: 120, y: 120 } })
  await expect(pageMenu()).toBeVisible()
  await expect(pageMenu().getByRole('menuitem')).toHaveText([
    /Copy/,
    /Select All/,
    'Highlight',
    'Underline',
    'Strikethrough',
    /Find “The first offline/
  ])
  await app.evaluate(async ({ clipboard }) => {
    await clipboard.writeText('<<empty>>')
  })
  await pageMenu().getByRole('menuitem', { name: /Copy/ }).click()
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toMatch(/^The first offline example/)
})

test('on an annotation: it is selected, and Delete removes it', async () => {
  const doc = await open(['annotated'])
  const count = () =>
    win.evaluate(async (id) => {
      const r = await window.__papertidyTest?.pageAnnotations(id, 0)
      return r?.ok ? r.value.length : -1
    }, doc)
  const before = await count()
  const annot = win.locator('[data-testid="annot"]').first()
  await expect(annot).toBeAttached()
  const id = Number(await annot.getAttribute('data-annot-id'))
  // Overlays let the pointer through to the page's own handler, as the annotation tests click.
  const b = await annot.boundingBox()
  if (!b) throw new Error('annotation not on screen')
  await win.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' })
  await expect(pageMenu().getByRole('menuitem', { name: /Delete/ })).toBeVisible()
  expect((await win.evaluate(() => window.__papertidyTest?.annotSelection()))?.ids).toEqual([id])
  await pageMenu()
    .getByRole('menuitem', { name: /Delete/ })
    .click()
  await expect.poll(count).toBeLessThan(before)
})

test('on the page: Rotate Page Right turns the page under the pointer; Shift+F10 opens it too', async () => {
  const doc = await open(['simple'])
  const before = await box(doc)
  expect(before && before.width < before.height).toBe(true)
  await win
    .getByTestId('page-slot')
    .first()
    .click({ button: 'right', position: { x: 30, y: 30 } })
  await pageMenu().getByRole('menuitem', { name: 'Rotate Page Right' }).click()
  await expect
    .poll(async () => {
      const b = await box(doc)
      return b ? b.width > b.height : false
    })
    .toBe(true)

  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Shift+F10')
  await expect(pageMenu()).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(pageMenu()).toBeHidden()
})

test('on a thumbnail: the page actions act on that page', async () => {
  const doc = await open(['organizer'])
  await win.getByTestId('thumbnail').nth(1).click({ button: 'right' })
  const m = win.getByTestId('thumbnail-context-menu')
  await expect(m).toBeVisible()
  await m.getByRole('menuitem', { name: 'Rotate Right' }).click()
  await expect
    .poll(async () => {
      const b = await box(doc, 1)
      return b ? b.width > b.height : false
    })
    .toBe(true)
  const first = await box(doc, 0)
  expect(first && first.width < first.height).toBe(true)
})

test('on a tab: Close Others, Copy Path, Show in Folder', async () => {
  await open(['simple', 'organizer', 'outline'])
  await app.evaluate(({ shell }) => {
    const g = globalThis as { __shown?: string[] }
    g.__shown = []
    shell.showItemInFolder = (p: string) => {
      g.__shown?.push(p)
    }
  })
  const tab = win.getByTestId('tab').nth(1)
  await tab.click({ button: 'right' })
  const m = win.getByTestId('tab-context-menu')
  await m.getByRole('menuitem', { name: /Show in (Folder|Finder)/ }).click()
  expect(await app.evaluate(() => (globalThis as { __shown?: string[] }).__shown)).toEqual([
    fixture('organizer').path
  ])
  await tab.click({ button: 'right' })
  await m.getByRole('menuitem', { name: 'Copy Path' }).click()
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe(fixture('organizer').path)
  await tab.click({ button: 'right' })
  await m.getByRole('menuitem', { name: 'Close Others' }).click()
  await expect(win.getByTestId('tab')).toHaveCount(1)
  await expect(win.getByTestId('tab')).toContainText('organizer.pdf')
})
