import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

test.beforeEach(async () => {
  app = await launchApp({ args: [fixture('pages1500').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 800 })
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 1500')
})

test.afterEach(async () => {
  await app.close()
})

const indicator = () => win.getByTestId('page-indicator')

async function goToPage(n: string): Promise<void> {
  const input = win.getByTestId('page-input')
  await input.click()
  await input.fill(n)
  await input.press('Enter')
}

async function clickMenu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(itemId)
    const click = item.click as () => void
    click()
  }, id)
}

test('page number box jumps; invalid input and Escape leave the page alone', async () => {
  await goToPage('500')
  await expect(indicator()).toHaveText('500 / 1500')
  await expect(win.getByTestId('page-input')).toHaveValue('500')
  await goToPage('0')
  await expect(indicator()).toHaveText('500 / 1500')
  await goToPage('99999')
  await expect(indicator()).toHaveText('500 / 1500')
  const input = win.getByTestId('page-input')
  await input.click()
  await input.fill('12')
  await input.press('Escape')
  await expect(input).toHaveValue('500')
  await expect(indicator()).toHaveText('500 / 1500')
})

test('first / previous / next / last buttons', async () => {
  await win.getByRole('button', { name: 'Last page' }).click()
  await expect(indicator()).toHaveText('1500 / 1500')
  await win.getByRole('button', { name: 'Previous page' }).click()
  await expect(indicator()).toHaveText('1499 / 1500')
  await win.getByRole('button', { name: 'First page' }).click()
  await expect(indicator()).toHaveText('1 / 1500')
  await win.getByRole('button', { name: 'Next page' }).click()
  await expect(indicator()).toHaveText('2 / 1500')
})

test('keyboard: End, Home, Page Down, arrows', async () => {
  const scroller = win.getByTestId('viewer-scroll')
  await scroller.focus()
  await win.keyboard.press('End')
  await expect(indicator()).toHaveText('1500 / 1500')
  await win.keyboard.press('Home')
  await expect(indicator()).toHaveText('1 / 1500')
  const top0 = await scroller.evaluate((el) => el.scrollTop)
  await win.keyboard.press('PageDown')
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(top0 + 300)
  await win.keyboard.press('Home')
  // Fit width: nothing to scroll sideways, so right/left turn pages.
  await win.keyboard.press('ArrowRight')
  await expect(indicator()).toHaveText('2 / 1500')
  await win.keyboard.press('ArrowLeft')
  await expect(indicator()).toHaveText('1 / 1500')
})

test('single-page mode: Page Down and the wheel turn pages at the end of a page', async () => {
  await win.getByLabel('Single page').click()
  await win.getByTestId('zoom-select').selectOption('fit-page')
  const scroller = win.getByTestId('viewer-scroll')
  await scroller.focus()
  await win.keyboard.press('PageDown')
  await expect(indicator()).toHaveText('2 / 1500')
  const box = await scroller.boundingBox()
  if (!box) throw new Error('no scroller box')
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.wheel(0, 120)
  await expect(indicator()).toHaveText('3 / 1500')
  await win.waitForTimeout(400)
  await win.mouse.wheel(0, -120)
  await expect(indicator()).toHaveText('2 / 1500')
})

test('back / forward through view history (toolbar and Alt+arrows)', async () => {
  await goToPage('300')
  await expect(indicator()).toHaveText('300 / 1500')
  await goToPage('900')
  await expect(indicator()).toHaveText('900 / 1500')

  await clickMenu('view-back')
  await expect(indicator()).toHaveText('300 / 1500')
  await win.getByRole('button', { name: 'Previous view' }).click()
  await expect(indicator()).toHaveText('1 / 1500')
  await expect(win.getByRole('button', { name: 'Previous view' })).toBeDisabled()

  await clickMenu('view-forward')
  await expect(indicator()).toHaveText('300 / 1500')
  await win.getByRole('button', { name: 'Next view' }).click()
  await expect(indicator()).toHaveText('900 / 1500')

  // Plain scrolling doesn't create history; a new jump clears forward history.
  await win.getByRole('button', { name: 'Previous view' }).click()
  await goToPage('42')
  await expect(win.getByRole('button', { name: 'Next view' })).toBeDisabled()
})
