import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

// M21: in Comment mode, dragging from blank page space selects the annotations the box touches.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

/** A point on page 1, as fractions of its box. */
async function at(fx: number, fy: number): Promise<{ x: number; y: number }> {
  const slot = win.getByTestId('page-slot').first()
  await expect(slot).toBeVisible()
  const b = await slot.boundingBox()
  if (!b) throw new Error('no page')
  return { x: b.x + b.width * fx, y: b.y + b.height * fy }
}

async function drag(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  await win.mouse.move(to.x, to.y, { steps: 6 })
  await win.mouse.up()
}

test('a marquee selects the annotations it touches; Shift adds; a click clears', async () => {
  app = await launchApp({ args: [fixture('simple').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-zoom-fit-page')?.click as () => void)()
  })
  await win.getByTestId('mode-comment').click()
  // Four boxes in the blank lower half of the page: a 2 × 2 grid.
  for (const [fx, fy] of [
    [0.2, 0.6],
    [0.6, 0.6],
    [0.2, 0.8],
    [0.6, 0.8]
  ] as const) {
    // The tool goes back to Select after each shape.
    await win.getByTestId('tool-rect').click()
    await drag(await at(fx, fy), await at(fx + 0.1, fy + 0.08))
  }
  await expect(win.locator('[data-testid="annot"]')).toHaveCount(4)
  await win.getByTestId('tool-select').click()
  const selected = async (): Promise<number> =>
    ((await win.evaluate(() => window.__papertidyTest?.annotSelection())) ?? { ids: [] }).ids.length

  // The left column: two of four.
  const start = await at(0.15, 0.55)
  const mid = await at(0.65, 0.72)
  await win.mouse.move(start.x, start.y)
  await win.mouse.down()
  await win.mouse.move(mid.x, mid.y, { steps: 4 })
  await expect(win.getByTestId('marquee')).toBeVisible()
  const end = await at(0.35, 0.92)
  await win.mouse.move(end.x, end.y, { steps: 4 })
  await win.mouse.up()
  await expect(win.getByTestId('marquee')).toHaveCount(0)
  await expect.poll(selected).toBe(2)

  // Shift + a marquee round the right column adds those two.
  await win.keyboard.down('Shift')
  await drag(await at(0.55, 0.55), await at(0.8, 0.95))
  await win.keyboard.up('Shift')
  await expect.poll(selected).toBe(4)

  // A click on blank space clears the selection.
  const blank = await at(0.9, 0.5)
  await win.mouse.click(blank.x, blank.y)
  await expect.poll(selected).toBe(0)
})
