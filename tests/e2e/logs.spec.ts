import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { launchApp, makeTempDir, shownMessages, stubMessageBox } from './launch'

// M19: PaperTidy's local log, Help > Reveal Logs and Help > About PaperTidy.

let app: ElectronApplication

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as () => void)()
  }, id)
}

test('the log records startup and renderer errors; Reveal Logs shows it; About names the versions', async () => {
  const userData = makeTempDir('papertidy-e2e-logs-')
  app = await launchApp({ userDataDir: userData })
  const win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  const file = join(userData, 'logs', 'papertidy.log')
  expect(readFileSync(file, 'utf8')).toMatch(/INFO {2}\[main\] PaperTidy \d+\.\d+\.\d+ started/)

  await win.evaluate(() => {
    console.error('papertidy-e2e marker: open failed', { openPassword: 'hunter2' })
    console.log('papertidy-e2e plain log (not kept)')
  })
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('papertidy-e2e marker')
  const text = readFileSync(file, 'utf8')
  expect(text).toMatch(/ERROR \[renderer\] papertidy-e2e marker/)
  expect(text).not.toContain('plain log')
  expect(text).not.toContain('hunter2')

  await app.evaluate(({ shell }) => {
    const g = globalThis as { __revealed?: string }
    shell.showItemInFolder = (p: string) => {
      g.__revealed = p
    }
  })
  await menu('help-reveal-logs')
  expect(await app.evaluate(() => (globalThis as { __revealed?: string }).__revealed)).toBe(file)

  await menu('help-about')
  await expect.poll(async () => (await shownMessages(app)).join('\n')).toMatch(/PaperTidy \d+\.\d+\.\d+/)
  expect((await shownMessages(app)).join('\n')).toMatch(/MuPDF 1\.28\.1.*Tesseract\.js 7\.0\.0/)
})

test('Check for Updates and Source Code open the project’s pages, only when asked', async () => {
  app = await launchApp()
  await expect((await app.firstWindow()).getByTestId('welcome')).toBeVisible()
  await app.evaluate(({ shell }) => {
    const g = globalThis as { __opened?: string[] }
    g.__opened = []
    shell.openExternal = (url: string) => {
      g.__opened?.push(url)
      return Promise.resolve()
    }
  })
  const opened = () => app.evaluate(() => (globalThis as { __opened?: string[] }).__opened)
  const shown = async () => (await shownMessages(app)).join('\n')

  await stubMessageBox(app, 1) // Cancel
  await menu('help-updates')
  await expect.poll(shown).toMatch(/You have PaperTidy \d+\.\d+\.\d+/)
  expect(await opened()).toEqual([])

  await stubMessageBox(app, 0) // Open Download Page
  await menu('help-updates')
  await expect.poll(opened).toEqual(['https://github.com/abishekbalaji/papertidy/releases/latest'])
  await menu('help-about') // Source Code
  await expect.poll(opened).toHaveLength(2)
  expect((await opened())?.[1]).toBe('https://github.com/abishekbalaji/papertidy')
})
