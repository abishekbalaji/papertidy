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
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

async function open(): Promise<void> {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
  await menu('view-edit-content')
  await expect(win.getByTestId('edit-content-toolbar')).toBeVisible()
  let last = -1
  await expect
    .poll(async () => {
      const z = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? -1
      const still = z === last
      last = z
      return still
    })
    .toBe(true)
}

const links = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageLinks(id, 0)
    return r?.ok ? r.value : []
  }, doc)
const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

async function screen(x: number, y: number): Promise<{ x: number; y: number }> {
  const slot = await win.locator('[data-testid="page-slot"][data-page="0"]').boundingBox()
  const zoom = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, doc)) ?? 1
  const s = (zoom * 4) / 3
  return { x: (slot?.x ?? 0) + x * s, y: (slot?.y ?? 0) + y * s }
}

test('drag out a link to page 2; it works for the reader; change it to a web address; delete it', async () => {
  await open()
  await win.getByTestId('content-tool-link').click()
  const a = await screen(100, 300)
  const b = await screen(260, 330)
  await win.mouse.move(a.x, a.y)
  await win.mouse.down()
  await win.mouse.move(b.x, b.y, { steps: 5 })
  await win.mouse.up()
  const dialog = win.getByTestId('link-dialog')
  await expect(dialog).toBeVisible()
  await win.getByTestId('link-page').fill('2')
  await win.getByTestId('link-save').click()
  await expect(dialog).toBeHidden()
  await expect
    .poll(async () => (await links()).map((l) => (l.target.kind === 'page' ? l.target.page : -1)))
    .toEqual([1])
  const [l] = await links()
  expect(l?.rect.map((v) => Math.round(v))).toEqual([100, 300, 260, 330])
  expect(await edit()).toMatchObject({ undoLabel: 'Add Link' })

  // Leave Edit Content: a click on the area goes to page 2.
  await win.getByRole('button', { name: 'Done' }).click()
  const mid = await screen(180, 315)
  await win.mouse.click(mid.x, mid.y)
  await expect(win.getByTestId('page-indicator')).toHaveText('2 / 2')

  await win.getByRole('button', { name: 'Previous view' }).click()
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 2')
  await menu('view-edit-content')
  await win.getByTestId('content-link').dblclick()
  await expect(dialog).toBeVisible()
  await win.getByTestId('link-kind-uri').check()
  await win.getByTestId('link-uri').fill('javascript:alert(1)')
  await win.getByTestId('link-save').click()
  await expect(win.getByTestId('link-error')).toBeVisible()
  await win.getByTestId('link-uri').fill('example.com/docs')
  await win.getByTestId('link-save').click()
  await expect(dialog).toBeHidden()
  await expect
    .poll(async () => (await links())[0]?.target)
    .toEqual({ kind: 'uri', uri: 'https://example.com/docs' })

  await win.getByTestId('content-delete-link').click()
  await expect.poll(links).toEqual([])
  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(async () => (await links()).length).toBe(1)
})
