import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// M21: copy, cut and paste annotations, within a document and between two.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

const docIds = (): Promise<string[]> =>
  win.getByTestId('tab').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset['docId'] ?? ''))

const annots = (doc: string) =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, doc)

/**
 * Clicks an annotation (overlays let the pointer through to the page): on
 * its left edge, since an unfilled shape is hit on its border.
 */
async function clickAnnot(id: number, button: 'left' | 'right' = 'left'): Promise<void> {
  const b = await win.locator(`[data-testid="annot"][data-annot-id="${id}"]`).boundingBox()
  if (!b) throw new Error(`annotation ${id} not on screen`)
  await win.mouse.click(b.x + 2, b.y + b.height / 2, { button })
}

test('copy into another document; paste twice on the same page (offset); cut; paste from the menu', async () => {
  app = await launchApp({ args: [fixture('annotated').path, fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('tab')).toHaveCount(2)
  const [annotated, simple] = await docIds()
  if (!annotated || !simple) throw new Error('no docs')
  await win.getByTestId('tab').nth(0).click()
  await expect(win.locator('[data-testid="annot"]').first()).toBeAttached()

  const square = (await annots(annotated)).find((a) => a.type === 'Square')
  if (!square) throw new Error('no square')
  await clickAnnot(square.id)
  await expect
    .poll(() => win.evaluate(() => window.__papertidyTest?.annotSelection().ids))
    .toEqual([square.id])
  await win.keyboard.press('Control+C')

  // Into the other document: where it was, selected.
  await win.getByTestId('tab').nth(1).click()
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Control+V')
  await expect.poll(async () => (await annots(simple)).length).toBe(1)
  const copy = (await annots(simple))[0]
  expect(copy?.type).toBe('Square')
  expect(copy?.rect.map(Math.round)).toEqual(square.rect.map(Math.round))
  expect(copy?.color).toEqual(square.color)
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, simple)).toBe(
    'Paste Annotation'
  )
  await expect
    .poll(() => win.evaluate(() => window.__papertidyTest?.annotSelection().ids))
    .toEqual([copy?.id])

  // Back on its own page, each paste lands 10 pt further down and right.
  await win.getByTestId('tab').nth(0).click()
  await win.getByTestId('viewer-scroll').focus()
  const before = (await annots(annotated)).length
  await win.keyboard.press('Control+V')
  await win.keyboard.press('Control+V')
  await expect.poll(async () => (await annots(annotated)).length).toBe(before + 2)
  const squares = (await annots(annotated)).filter((a) => a.type === 'Square')
  const xs = squares.map((a) => Math.round(a.rect[0] - square.rect[0])).sort((a, b) => a - b)
  expect(xs).toEqual([0, 10, 20])

  // Cut the last paste: it goes; pasting brings it back.
  const last = squares.find((a) => Math.round(a.rect[0] - square.rect[0]) === 20)
  if (!last) throw new Error('no paste')
  await clickAnnot(last.id)
  await win.keyboard.press('Control+X')
  await expect.poll(async () => (await annots(annotated)).length).toBe(before + 1)

  // The right-click menu pastes too.
  const slot = await win.getByTestId('page-slot').first().boundingBox()
  if (!slot) throw new Error('no page')
  // The page's blank top-right margin (the page is taller than the window).
  await win.mouse.click(slot.x + slot.width - 20, slot.y + 20, { button: 'right' })
  await win
    .getByTestId('page-context-menu')
    .getByRole('menuitem', { name: /Paste Annotations/ })
    .click()
  await expect.poll(async () => (await annots(annotated)).length).toBe(before + 2)
})
