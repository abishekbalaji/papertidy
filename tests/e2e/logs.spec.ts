import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { launchApp, makeTempDir, shownMessages } from './launch'

// M19: Folio's local log, Help > Reveal Logs and Help > About Folio.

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
  const userData = makeTempDir('folio-e2e-logs-')
  app = await launchApp({ userDataDir: userData })
  const win = await app.firstWindow()
  await expect(win.getByTestId('welcome')).toBeVisible()
  const file = join(userData, 'logs', 'folio.log')
  expect(readFileSync(file, 'utf8')).toMatch(/INFO {2}\[main\] Folio \d+\.\d+\.\d+ started/)

  await win.evaluate(() => {
    console.error('folio-e2e marker: open failed', { openPassword: 'hunter2' })
    console.log('folio-e2e plain log (not kept)')
  })
  await expect.poll(() => readFileSync(file, 'utf8')).toContain('folio-e2e marker')
  const text = readFileSync(file, 'utf8')
  expect(text).toMatch(/ERROR \[renderer\] folio-e2e marker/)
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
  await expect.poll(async () => (await shownMessages(app)).join('\n')).toMatch(/Folio \d+\.\d+\.\d+/)
  expect((await shownMessages(app)).join('\n')).toMatch(/MuPDF 1\.28\.1.*Tesseract\.js 7\.0\.0/)
})
