import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

async function open(name: string): Promise<string> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  return (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

test.afterEach(async () => {
  await app.close()
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

async function accelerator(id: string): Promise<string | null | undefined> {
  return app.evaluate(
    ({ Menu }, itemId) => Menu.getApplicationMenu()?.getMenuItemById(itemId)?.accelerator,
    id
  )
}

const edit = (docId: string) => win.evaluate((id) => window.__papertidyTest?.edit(id), docId)

async function firstSlot(): Promise<{ width: number; height: number }> {
  const box = await win.getByTestId('page-slot').first().boundingBox()
  return { width: box?.width ?? 0, height: box?.height ?? 0 }
}

/** The sharp bitmap of page 1 is cached at the page's (rotated) device size. */
async function expectSharpPage0(docId: string, landscape: boolean): Promise<void> {
  await expect
    .poll(async () => {
      const d = await win.evaluate((id) => window.__papertidyTest?.viewer(id), docId)
      const s = d?.sharp.find((p) => p.page === 0)
      if (!s?.bitmap) return 'pending'
      const wide = s.bitmap.width > s.bitmap.height
      return Math.abs(s.bitmap.width - s.boxWidth) <= 2 && wide === landscape ? 'ok' : 'wrong'
    })
    .toBe('ok')
}

test('Rotate Page Right/Left re-renders the page at its new size; menu and shortcuts', async () => {
  const docId = await open('simple')
  const portrait = await firstSlot()
  expect(portrait.height).toBeGreaterThan(portrait.width)
  expect(await edit(docId)).toMatchObject({ version: 1, canUndo: false, dirty: false })

  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(docId))?.version).toBe(2)
  expect(await edit(docId)).toMatchObject({ canUndo: true, undoLabel: 'Rotate Page', dirty: true })
  // Fit Width refits the now-landscape page; its aspect ratio is the rotated one.
  const landscape = await firstSlot()
  expect(landscape.width / landscape.height).toBeCloseTo(portrait.height / portrait.width, 2)
  await expectSharpPage0(docId, true)
  expect((await win.evaluate((id) => window.__papertidyTest?.viewer(id), docId))?.version).toBe(2)

  await menu('doc-rotate-left')
  await expect.poll(async () => (await edit(docId))?.version).toBe(3)
  const back = await firstSlot()
  expect(back.height).toBeCloseTo(portrait.height, 0)
  await expectSharpPage0(docId, false)

  // Native accelerators (Playwright key presses don't reach the OS menu).
  expect(await accelerator('doc-rotate-right')).toBe('CmdOrCtrl+Shift+=')
  expect(await accelerator('doc-rotate-left')).toBe('CmdOrCtrl+Shift+-')
})

test('text and search follow the rotated page', async () => {
  const docId = await open('simple')
  await menu('edit-find')
  await win.getByTestId('find-input').fill('Hello Folio')
  await expect(win.getByTestId('find-count')).toContainText('1 of 1')
  const hlBefore = await win.getByTestId('search-highlights').first().boundingBox()

  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(docId))?.version).toBe(2)
  await expect(win.getByTestId('find-count')).toHaveText('1 of 1')
  // The highlight moved with the text: rotated 90° clockwise, the line now runs down the page's right side.
  const slot = await win.getByTestId('page-slot').first().boundingBox()
  await expect
    .poll(async () => {
      const poly = win.locator('[data-testid="search-highlights"] polygon').first()
      const b = await poly.boundingBox()
      return b && slot ? b.height > b.width && b.x > slot.x + slot.width / 2 : false
    })
    .toBe(true)
  expect(hlBefore).not.toBeNull()

  // The rotated text is selectable where it now is.
  await win.waitForFunction((id) => window.__papertidyTest?.charPoint(id, 0, 0, 0, 'center') != null, docId)
  const p = await win.evaluate((id) => window.__papertidyTest?.charPoint(id, 0, 0, 0, 'center'), docId)
  expect(p).toBeTruthy()
  expect(p && slot ? p.x > slot.x + slot.width / 2 : false).toBe(true)
})

test('a document that forbids page changes says so and stays unchanged', async () => {
  const docId = await open('ownerRestricted')
  await menu('doc-rotate-right')
  await expect(win.getByText('allow this change', { exact: false })).toBeVisible()
  expect(await edit(docId)).toMatchObject({ version: 1, dirty: false })
})

async function menuItem(id: string): Promise<{ label: string; enabled: boolean } | null> {
  return app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    return item ? { label: item.label, enabled: item.enabled } : null
  }, id)
}

const isLandscape = async (): Promise<boolean> => {
  const s = await firstSlot()
  return s.width > s.height
}

test('Undo/Redo: Edit menu labels, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z and menu clicks', async () => {
  const docId = await open('simple')
  await expect.poll(() => menuItem('edit-undo')).toEqual({ label: 'Undo', enabled: false })
  expect(await accelerator('edit-undo')).toBe('CmdOrCtrl+Z')
  expect(await accelerator('edit-redo')).toBe('Ctrl+Y')

  await menu('doc-rotate-right')
  await expect.poll(() => menuItem('edit-undo')).toEqual({ label: 'Undo Rotate Page', enabled: true })
  expect(await menuItem('edit-redo')).toEqual({ label: 'Redo', enabled: false })
  expect(await isLandscape()).toBe(true)

  await win.getByTestId('viewer-scroll').click({ position: { x: 5, y: 5 } })
  await win.keyboard.press('Control+Z')
  await expect.poll(isLandscape).toBe(false)
  expect(await edit(docId)).toMatchObject({ canUndo: false, canRedo: true, dirty: false })
  await expect.poll(() => menuItem('edit-redo')).toEqual({ label: 'Redo Rotate Page', enabled: true })
  expect(await menuItem('edit-undo')).toEqual({ label: 'Undo', enabled: false })

  await win.keyboard.press('Control+Y')
  await expect.poll(isLandscape).toBe(true)
  await win.keyboard.press('Control+Z')
  await expect.poll(isLandscape).toBe(false)
  await win.keyboard.press('Control+Shift+Z')
  await expect.poll(isLandscape).toBe(true)
  expect(await edit(docId)).toMatchObject({ dirty: true })

  await menu('edit-undo')
  await expect.poll(isLandscape).toBe(false)
  await menu('edit-redo')
  await expect.poll(isLandscape).toBe(true)
})

test('a focused text field keeps its own undo', async () => {
  const docId = await open('simple')
  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(docId))?.version).toBe(2)
  await menu('edit-find')
  const input = win.getByTestId('find-input')
  await input.pressSequentially('abc')
  await expect(input).toHaveValue('abc')
  await input.press('Control+Z')
  await expect(input).not.toHaveValue('abc')
  // Edit > Undo with the field focused undoes in the field, not the document.
  await input.pressSequentially('xyz')
  await menu('edit-undo')
  await win.waitForTimeout(300)
  expect(await edit(docId)).toMatchObject({ version: 2, canUndo: true })
  expect(await isLandscape()).toBe(true)
})

test('an edit re-renders only its own page; the other pages keep their bitmaps', async () => {
  const docId = await open('pages500')
  await win.getByTestId('zoom-select').selectOption('0.5')
  const sharpOf = async (page: number) =>
    (await win.evaluate((id) => window.__papertidyTest?.viewer(id), docId))?.sharp.find(
      (p) => p.page === page
    )
  await expect
    .poll(async () => (await sharpOf(1))?.bitmap != null && (await sharpOf(0))?.bitmap != null)
    .toBe(true)
  await menu('doc-rotate-right')
  await expect.poll(async () => (await edit(docId))?.version).toBe(2)
  // Page 2 was not touched: its render is still current, with no wait.
  expect((await sharpOf(1))?.bitmap).not.toBeNull()
  // Page 1 re-renders at its new (landscape) shape.
  await expectSharpPage0(docId, true)
})
