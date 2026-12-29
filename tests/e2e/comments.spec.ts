import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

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
  await win.getByRole('tab', { name: 'Comments' }).click()
  await expect(win.getByTestId('annotations-panel')).toBeVisible()
}

test('the Comments tab lists annotations by page with replies counted; filters by type and author', async () => {
  await open('foreignAnnots')
  // 9 annotations, of which 2 are replies in the note's thread.
  await expect(win.getByTestId('annots-count')).toHaveText('7 comments')
  await expect(win.getByTestId('annots-item')).toHaveCount(7)
  await expect(win.getByTestId('annots-item').filter({ hasText: 'Please review' })).toContainText('2 replies')

  await win.getByTestId('annots-filter-type').selectOption('Square')
  await expect(win.getByTestId('annots-item')).toHaveCount(1)
  await expect(win.getByTestId('annots-item')).toContainText('Rectangle · Acrobat User')
  await win.getByTestId('annots-filter-type').selectOption('')
  await win.getByTestId('annots-filter-author').selectOption('Acrobat User')
  await expect(win.getByTestId('annots-item')).toHaveCount(4)
  await win.getByTestId('annots-filter-author').selectOption('')
  await expect(win.getByTestId('annots-item')).toHaveCount(7)
})

test('clicking a comment selects it; the list follows edits', async () => {
  await open('annotated')
  await expect(win.getByTestId('annots-count')).toHaveText('6 comments')
  const stamp = win.getByTestId('annots-item').filter({ hasText: 'Stamp' })
  await stamp.click()
  const id = Number(await stamp.getAttribute('data-annot-id'))
  expect(await win.evaluate(() => window.__papertidyTest?.annotSelection().ids)).toEqual([id])
  await win.getByTestId('viewer-scroll').focus()
  await win.keyboard.press('Delete')
  await expect(win.getByTestId('annots-count')).toHaveText('5 comments')
  await win.keyboard.press('Control+Z')
  await expect(win.getByTestId('annots-count')).toHaveText('6 comments')
})

test('a document without annotations says so', async () => {
  await open('simple')
  await expect(win.getByText('This document has no comments.')).toBeVisible()
  expect(doc).not.toBe('')
})
