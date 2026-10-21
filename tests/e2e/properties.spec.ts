import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, openCommentToolbar } from './launch'

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function open(name: string, userDataDir?: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path], ...(userDataDir ? { userDataDir } : {}) })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__folioTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__folioTest?.activeDoc())) ?? ''
  // The properties panel comes with the Comment toolbar.
  await openCommentToolbar(app, win, doc)
  await expect(win.getByTestId('properties-panel')).toBeVisible()
  // The narrower viewer re-fits the page: wait until the zoom holds still.
  let last = -1
  await expect
    .poll(async () => {
      const z = (await win.evaluate((id) => window.__folioTest?.viewer(id)?.zoom, doc)) ?? -1
      const still = z === last
      last = z
      return still
    })
    .toBe(true)
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

type A = {
  id: number
  type: string
  color: readonly number[]
  interiorColor: readonly number[]
  opacity: number
  borderWidth: number
  borderStyle: string
  author: string
  rect: readonly [number, number, number, number]
  font?: { name: string }
}
const annots = (): Promise<A[]> =>
  win.evaluate(async (id) => {
    const r = await window.__folioTest?.pageAnnotations(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const byType = async (t: string): Promise<A> => {
  const a = (await annots()).find((x) => x.type === t)
  if (!a) throw new Error(t)
  return a
}
const undoLabel = () => win.evaluate((id) => window.__folioTest?.edit(id).undoLabel, doc)

async function select(a: A, edge = false): Promise<void> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__folioTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  const x = edge ? a.rect[0] + 1 : (a.rect[0] + a.rect[2]) / 2
  const y = (a.rect[1] + a.rect[3]) / 2
  await expect(win.locator(`[data-testid="annot"][data-annot-id="${a.id}"]`)).toBeAttached()
  await win.mouse.click((slot?.x ?? 0) + x * s, (slot?.y ?? 0) + y * s)
  await expect(win.getByTestId('properties-panel')).toBeVisible()
}

test('the properties panel changes colour, fill, width, style, opacity and author, one undo step each', async () => {
  await open('annotated')
  const sq = await byType('Square')
  await select(sq, true)
  await expect(win.getByTestId('properties-panel')).toContainText('Rectangle')

  await win.getByTestId('prop-color-blue').click()
  await expect.poll(async () => (await byType('Square')).color).toEqual([0.13, 0.4, 0.95])
  expect(await undoLabel()).toBe('Change Colour')
  await win.getByTestId('prop-fill-green').click()
  await expect.poll(async () => (await byType('Square')).interiorColor).toEqual([0.42, 0.85, 0.39])
  await win.getByTestId('prop-width-6').click()
  await expect.poll(async () => (await byType('Square')).borderWidth).toBe(6)
  await win.getByTestId('prop-style-dashed').click()
  await expect.poll(async () => (await byType('Square')).borderStyle).toBe('Dashed')

  // Opacity: a slider change is one step, on release.
  await win.getByTestId('prop-opacity').focus()
  await win.keyboard.press('ArrowLeft')
  await win.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await byType('Square')).opacity).toBeCloseTo(0.9, 2)
  expect(await undoLabel()).toBe('Change Opacity')

  await win.getByTestId('prop-author').fill('Reviewer B')
  await win.getByTestId('prop-author').press('Enter')
  await expect.poll(async () => (await byType('Square')).author).toBe('Reviewer B')

  await win.keyboard.press('Control+Z')
  await expect.poll(async () => (await byType('Square')).author).not.toBe('Reviewer B')
})

test('a text box gets font settings; a locked one is read-only', async () => {
  await open('annotated')
  await select(await byType('FreeText'))
  await win.getByTestId('prop-font').selectOption('Cour')
  await expect.poll(async () => (await byType('FreeText')).font?.name).toBe('Cour')
  expect(await undoLabel()).toBe('Change Font')
  await app.close()

  await open('foreignAnnots')
  await select(await byType('FreeText'))
  await expect(win.getByTestId('properties-panel')).toContainText('Locked')
  await expect(win.getByTestId('prop-color-blue')).toHaveCount(0)
})

test('Preferences sets the author; the Comment toolbar keeps its choices across restarts', async () => {
  const userData = makeTempDir('folio-ud-')
  await open('simple', userData)
  await menu('edit-preferences')
  await expect(win.getByTestId('preferences-dialog')).toBeVisible()
  await win.getByTestId('pref-author').fill('Pat Reviewer')
  await win.getByTestId('pref-recovery').selectOption('60')
  await win.getByTestId('pref-save').click()
  await expect(win.getByTestId('preferences-dialog')).toHaveCount(0)
  expect(await win.evaluate(() => window.folio.settings.get())).toMatchObject({
    annotationAuthor: 'Pat Reviewer',
    recoveryIntervalSec: 60
  })

  await win.getByTestId('tool-pen').click()
  await win.getByTestId('color-red').click()
  await win.getByTestId('width-8').click()
  await expect
    .poll(async () => (await win.evaluate(() => window.folio.settings.get())).annotationTools.widths['pen'])
    .toBe(8)
  await app.close()

  await open('simple', userData)
  await win.getByTestId('tool-pen').click()
  await expect(win.getByTestId('color-red')).toHaveAttribute('aria-checked', 'true')
  await expect(win.getByTestId('width-8')).toHaveAttribute('aria-checked', 'true')
})
