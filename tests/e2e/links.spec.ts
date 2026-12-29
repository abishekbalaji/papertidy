import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

/** Replaces shell.openExternal in main with a recorder. */
async function stubOpenExternal(): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = (url: string) => {
      g.__opened.push(url)
      return Promise.resolve()
    }
  })
}

const opened = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)

test.beforeEach(async () => {
  app = await launchApp({ args: [fixture('links').path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 800 })
  await expect(win.getByTestId('page-indicator')).toHaveText('1 / 4')
  await stubOpenExternal()
  // Fit page so all of page 1's links are on screen.
  await win.getByTestId('zoom-select').selectOption('fit-page')
})

test.afterEach(async () => {
  await app.close()
})

const link = (name: string) => win.getByRole('link', { name, exact: true })
const indicator = () => win.getByTestId('page-indicator')

test('internal links jump, honouring XYZ positions, and Back returns', async () => {
  await link('Go to page 3').click()
  await expect(indicator()).toHaveText('3 / 4')
  await win.getByRole('button', { name: 'Previous view' }).click()
  await expect(indicator()).toHaveText('1 / 4')

  await link('Go to page 2').click()
  await expect(indicator()).toHaveText('2 / 4')
  // The XYZ target (y = 280 pt down page 2) is at the top of the viewport.
  const docId = await win.getByTestId('tab').first().getAttribute('data-doc-id')
  const v = await win.evaluate((id) => window.__papertidyTest?.viewer(id ?? ''), docId)
  const box = v?.pageBoxes[1]
  if (!v || !box) throw new Error('no viewer')
  const expectedTop = box.y + 280 * v.zoom * (4 / 3)
  expect(Math.abs(v.scrollTop - Math.min(expectedTop, v.contentHeight - v.viewport.height))).toBeLessThan(2)
})

test('external links ask first, then open in the system browser or mail app', async () => {
  await link('https://example.com/folio-test').click()
  const dialog = win.getByTestId('external-link-dialog')
  await expect(dialog).toBeVisible()
  await expect(win.getByTestId('external-link-url')).toHaveText('https://example.com/folio-test')
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(await opened()).toEqual([])

  await link('https://example.com/folio-test').click()
  await win.getByRole('button', { name: 'Open', exact: true }).click()
  await expect.poll(opened).toEqual(['https://example.com/folio-test'])

  await link('mailto:someone@example.com').click()
  await expect(win.getByText('Open your email app?')).toBeVisible()
  await win.getByRole('button', { name: 'Open', exact: true }).click()
  await expect.poll(opened).toEqual(['https://example.com/folio-test', 'mailto:someone@example.com'])
})

test('JavaScript and broken links never open anything', async () => {
  // MuPDF may not expose a JavaScript-action link at all; if it does, clicking it must be refused.
  const all = win.getByTestId('pdf-link')
  const count = await all.count()
  for (let i = 0; i < count; i++) {
    const label = (await all.nth(i).getAttribute('aria-label')) ?? ''
    if (/^javascript:/i.test(label)) {
      await all.nth(i).click()
      await expect(win.getByText('This link can’t be opened.')).toBeVisible()
    }
  }
  await link('Broken link').click()
  await expect(
    win.getByText('This link points to a place that doesn’t exist in this document.')
  ).toBeVisible()
  await expect(win.getByTestId('external-link-dialog')).toBeHidden()
  await expect(indicator()).toHaveText('1 / 4')
  expect(await opened()).toEqual([])

  // Main re-validates whatever the renderer asks for.
  const accepted = await win.evaluate(() => window.papertidy.shell.openExternal('javascript:alert(1)'))
  expect(accepted).toBe(false)
  expect(await opened()).toEqual([])
})

test('a link on a rotated page is clickable where its text is', async () => {
  await win.getByRole('button', { name: 'Last page' }).click()
  await expect(indicator()).toHaveText('4 / 4')
  await link('Go to page 1').click()
  await expect(indicator()).toHaveText('1 / 4')
})
