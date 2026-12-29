import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, stubDialogs } from './launch'

let app: ElectronApplication
let win: Page

async function open(name: string): Promise<void> {
  app = await launchApp({ args: [fixture(name).path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1200, height: 860 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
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

test('Export Text as .txt: page separators, copy-style text, a note for image-only pages', async () => {
  await open('textFeatures')
  const out = join(makeTempDir('papertidy-export-'), 'out.txt')
  await stubDialogs(app, { save: out })
  await menu('file-export-txt')
  await expect(win.getByText('Exported text to out.txt')).toBeVisible()
  const text = readFileSync(out, 'utf8')
  expect(text.startsWith('--- Page 1 ---\n\n')).toBe(true)
  expect(text).toContain(fixture('textFeatures').expect?.['copyPage0'])
  expect(text).toContain('--- Page 2 ---\n\nLeft column line 1\n')
  expect(text).toContain('--- Page 5 ---\n\n[No text on this page. It may be a scanned image.]')
})

test('Export as Markdown: the title, then each page’s text with a rule between pages (M14 format)', async () => {
  await open('simple')
  const out = join(makeTempDir('papertidy-export-'), 'out.md')
  await stubDialogs(app, { save: out })
  await menu('file-export-md')
  await expect(win.getByText('Exported to out.md')).toBeVisible()
  const md = readFileSync(out, 'utf8')
  expect(md.startsWith('# Simple text fixture\n\n')).toBe(true)
  expect(md).toContain('Hello Folio')
  expect(md).toContain('\n\n---\n\n')
  expect(md.indexOf('Hello Folio')).toBeLessThan(md.indexOf('Second page'))
})

test('a long export can be cancelled; nothing is written', async () => {
  await open('pages1500')
  const out = join(makeTempDir('papertidy-export-'), 'big.txt')
  await stubDialogs(app, { save: out })
  await menu('file-export-txt')
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(win.getByText('Export cancelled.')).toBeVisible()
  await win.waitForTimeout(500)
  expect(existsSync(out)).toBe(false)
})

test('pages without text say so (OCR hint)', async () => {
  await open('scanned')
  await expect(win.getByTestId('no-text-hint').first()).toBeVisible()
  await expect(win.getByTestId('no-text-hint').first()).toContainText('No text on this page')
  await app.close()
  await open('simple')
  await expect(win.getByTestId('page-slot').first()).toBeVisible()
  await win.waitForTimeout(500)
  await expect(win.getByTestId('no-text-hint')).toHaveCount(0)
})
