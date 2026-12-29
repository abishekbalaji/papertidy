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
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

/** Document > Prepare Form. Its properties panel narrows the viewer: wait for the pages to settle. */
async function prepareForm(): Promise<void> {
  await menu('doc-prepare-form')
  await expect(win.getByTestId('form-toolbar')).toBeVisible()
  await expect(win.getByTestId('field-properties')).toBeVisible()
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

const fields = () =>
  win.evaluate(async (id) => {
    const r = await window.__papertidyTest?.pageFields(id, 0)
    return r?.ok ? r.value : []
  }, doc)

/** Drags (or clicks, with dx = dy = 0) at fractions of the first page. */
async function draw(fx: number, fy: number, dx: number, dy: number): Promise<void> {
  // Page slots are replaced when a page changes (D-026): wait for the current one.
  const box = async () => win.getByTestId('page-slot').first().boundingBox()
  await expect.poll(async () => (await box()) !== null).toBe(true)
  const slot = await box()
  if (!slot) throw new Error('no page')
  const x = slot.x + slot.width * fx
  const y = slot.y + slot.height * fy
  await win.mouse.move(x, y)
  await win.mouse.down()
  if (dx || dy) await win.mouse.move(x + dx, y + dy, { steps: 5 })
  await win.mouse.up()
}

test('draw a text field, name it, make it required; then fill it', async () => {
  await open('simple')
  await prepareForm()
  await win.getByRole('button', { name: 'Text field' }).click()
  await draw(0.2, 0.5, 220, 28)
  await expect.poll(async () => (await fields()).map((f) => f.name)).toEqual(['Text 1'])
  const props = win.getByTestId('field-properties')
  await expect(props.getByTestId('fp-name')).toHaveValue('Text 1')
  await props.getByTestId('fp-name').fill('Full name')
  await props.getByTestId('fp-name').press('Enter')
  await expect.poll(async () => (await fields())[0]?.name).toBe('Full name')
  await props.getByTestId('fp-required').check()
  await expect.poll(async () => (await fields())[0]?.required).toBe(true)
  await props.getByTestId('fp-size').fill('14')
  await props.getByTestId('fp-size').press('Enter')
  await expect.poll(async () => (await fields())[0]?.fontSize).toBe(14)
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)).toBe('Change Field')
  // Done: the field fills like any other.
  await win.getByRole('button', { name: 'Done' }).click()
  await expect(win.getByTestId('form-toolbar')).toBeHidden()
  await win.locator('[data-testid="form-field"][data-field="Full name"]').click()
  await win.keyboard.type('Ada')
  await win.keyboard.press('Enter')
  await expect.poll(async () => (await fields())[0]?.value).toBe('Ada')
})

test('radio buttons join the selected group; a dropdown gets its options; Delete removes a field', async () => {
  await open('simple')
  await prepareForm()
  await win.getByRole('button', { name: 'Radio button' }).click()
  await draw(0.2, 0.5, 0, 0)
  await expect.poll(async () => (await fields()).length).toBe(1)
  await draw(0.3, 0.5, 0, 0)
  await expect
    .poll(async () => (await fields()).map((f) => `${f.name}:${f.onValue}`))
    .toEqual(['Radio Group 1:Choice 1', 'Radio Group 1:Choice 2'])
  await win.getByRole('button', { name: 'Dropdown' }).click()
  await draw(0.2, 0.6, 0, 0)
  const props = win.getByTestId('field-properties')
  await expect(props.getByTestId('fp-name')).toHaveValue('Dropdown 1')
  await props.getByTestId('fp-options').fill('Small\nMedium\nLarge')
  await props.getByTestId('fp-name').click()
  await expect
    .poll(async () => (await fields()).find((f) => f.kind === 'combo')?.options.map((o) => o.label))
    .toEqual(['Small', 'Medium', 'Large'])
  // Select the first radio button and delete it.
  await win.locator('[data-testid="design-field"]').first().click()
  await win.keyboard.press('Delete')
  await expect.poll(async () => (await fields()).length).toBe(2)
  expect(await win.evaluate((id) => window.__papertidyTest?.edit(id).undoLabel, doc)).toBe('Delete Field')
})
