import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string): Promise<string> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  const docId = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await expect(win.locator('[data-testid="annot"]').first()).toBeAttached()
  return docId
}

const annots = (docId: string) =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, docId)
const selected = () => win.evaluate(() => window.__papertidyTest?.annotSelection().ids ?? [])
const edit = (docId: string) => win.evaluate((id) => window.__papertidyTest?.edit(id), docId)

/** Screen box of an annotation's overlay element. */
async function boxOf(id: number): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await win.locator(`[data-testid="annot"][data-annot-id="${id}"]`).boundingBox()
  if (!b) throw new Error(`annotation ${id} not on screen`)
  return b
}

async function idOf(
  docId: string,
  pred: (a: Awaited<ReturnType<typeof annots>>[number]) => boolean
): Promise<number> {
  const a = (await annots(docId)).find(pred)
  if (!a) throw new Error('annotation not found')
  return a.id
}

test('click selects an annotation (not text), Shift+click adds, Delete deletes, Ctrl+Z restores', async () => {
  const docId = await open('annotated')
  const square = await idOf(docId, (a) => a.type === 'Square')
  const stamp = await idOf(docId, (a) => a.type === 'Stamp')
  const sq = await boxOf(square)

  // Hover the square's border: an outline (no tooltip: it has no author or text).
  await win.mouse.move(sq.x + 2, sq.y + sq.height / 2)
  await expect(win.getByTestId('annot-hover')).toHaveCount(1)
  await expect(win.getByTestId('annot-tooltip')).toHaveCount(0)
  // The empty middle of an unfilled rectangle isn't the annotation.
  await win.mouse.move(sq.x + sq.width / 2, sq.y + sq.height / 2)
  await expect(win.getByTestId('annot-hover')).toHaveCount(0)

  await win.mouse.click(sq.x + 2, sq.y + sq.height / 2)
  expect(await selected()).toEqual([square])
  await expect(win.getByTestId('annot-selection')).toHaveCount(1)
  const st = await boxOf(stamp)
  await win.keyboard.down('Shift')
  await win.mouse.click(st.x + st.width / 2, st.y + st.height / 2)
  await win.keyboard.up('Shift')
  expect([...(await selected())].sort()).toEqual([square, stamp].sort())

  await win.keyboard.press('Delete')
  await expect.poll(async () => (await annots(docId)).length).toBe(5)
  expect(await edit(docId)).toMatchObject({ undoLabel: 'Delete Annotations', dirty: true })
  expect(await selected()).toEqual([])
  await win.keyboard.press('Control+Z')
  await expect.poll(async () => (await annots(docId)).length).toBe(7)

  // A click on empty page area clears the selection. (Right after the undo the
  // page's annotations reload, so the first click may come too early: retry.)
  await expect
    .poll(async () => {
      await win.mouse.click(sq.x + 2, sq.y + sq.height / 2)
      return selected()
    })
    .toEqual([square])
  await win.mouse.click(sq.x + sq.width / 2, sq.y + sq.height + 120)
  expect(await selected()).toEqual([])
})

test('a highlight is selected by clicking it; replies are part of their note', async () => {
  const docId = await open('annotated')
  const hl = await idOf(docId, (a) => a.type === 'Highlight')
  const b = await boxOf(hl)
  await win.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  expect(await selected()).toEqual([hl])
  // No text selection started underneath.
  await expect(win.getByTestId('selection-overlay')).toHaveCount(0)

  const note = await idOf(docId, (a) => a.type === 'Text' && a.inReplyTo === null)
  const n = await boxOf(note)
  await win.mouse.move(n.x + n.width / 2, n.y + n.height / 2)
  await expect(win.getByTestId('annot-tooltip')).toContainText('1 reply')
  await win.mouse.click(n.x + n.width / 2, n.y + n.height / 2)
  expect(await selected()).toEqual([note])
  // Deleting the note takes its reply with it.
  await win.keyboard.press('Delete')
  await expect.poll(async () => (await annots(docId)).filter((a) => a.type === 'Text').length).toBe(0)
})

test('annotations from other apps show as they are; locked ones can’t be deleted, unsupported ones can', async () => {
  const docId = await open('foreignAnnots')
  // The square's own magenta appearance is on screen.
  const square = await idOf(docId, (a) => a.type === 'Square')
  const sq = await boxOf(square)
  await win.mouse.move(sq.x + 2, sq.y + sq.height / 2)
  await expect(win.getByTestId('annot-tooltip')).toContainText('Rectangle · Acrobat User')
  await expect(win.getByTestId('annot-tooltip')).toContainText('Cloudy box from Acrobat')
  const canvas = await win.getByTestId('viewer-canvas').boundingBox()
  const dpr = await win.evaluate(() => window.devicePixelRatio)
  const px = await win.evaluate(({ x, y }) => window.__papertidyTest?.canvasPixel(x, y), {
    x: Math.round((sq.x + 10 - (canvas?.x ?? 0)) * dpr),
    y: Math.round((sq.y + 10 - (canvas?.y ?? 0)) * dpr)
  })
  expect(px?.slice(0, 3)).toEqual([255, 0, 255])

  const locked = await idOf(docId, (a) => a.type === 'FreeText')
  const lb = await boxOf(locked)
  await win.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2)
  await expect(win.getByTestId('annot-tooltip')).toContainText('Locked')
  await win.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2)
  await win.keyboard.press('Delete')
  await expect(win.getByText('A selected annotation is locked')).toBeVisible()
  expect((await annots(docId)).some((a) => a.id === locked)).toBe(true)

  const attachment = await idOf(docId, (a) => a.type === 'FileAttachment')
  const ab = await boxOf(attachment)
  await win.mouse.move(ab.x + ab.width / 2, ab.y + ab.height / 2)
  await expect(win.getByTestId('annot-tooltip')).toContainText('can show this annotation but not edit it')
  await win.mouse.click(ab.x + ab.width / 2, ab.y + ab.height / 2)
  await win.keyboard.press('Delete')
  await expect.poll(async () => (await annots(docId)).some((a) => a.id === attachment)).toBe(false)
})

test('Edit > Delete deletes the selection; a text field keeps its Delete key', async () => {
  const docId = await open('annotated')
  const stamp = await idOf(docId, (a) => a.type === 'Stamp')
  const st = await boxOf(stamp)
  await win.mouse.click(st.x + st.width / 2, st.y + st.height / 2)
  await app.evaluate(({ Menu }) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById('edit-find')?.click as (() => void) | undefined
    click?.()
  })
  const input = win.getByTestId('find-input')
  await input.pressSequentially('abc')
  await input.press('Backspace')
  await expect(input).toHaveValue('ab')
  expect((await annots(docId)).some((a) => a.id === stamp)).toBe(true)
  await app.evaluate(({ Menu }) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById('edit-delete')?.click as (() => void) | undefined
    click?.()
  })
  // The find box has focus, so Edit > Delete leaves the annotation alone too.
  expect((await annots(docId)).some((a) => a.id === stamp)).toBe(true)
  await win.keyboard.press('Escape')
  await win.mouse.click(st.x + st.width / 2, st.y + st.height / 2)
  await app.evaluate(({ Menu }) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById('edit-delete')?.click as (() => void) | undefined
    click?.()
  })
  await expect.poll(async () => (await annots(docId)).some((a) => a.id === stamp)).toBe(false)
})
