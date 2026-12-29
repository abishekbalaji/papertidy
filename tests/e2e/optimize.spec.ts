import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir, shownMessages, stubMessageBox } from './launch'

// Optimize File Size (M12): the breakdown, presets, the report, never
// larger, Cancel, undo, and saving as name_optimized.pdf.

let app: ElectronApplication
let win: Page
let doc: string

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

function copyOf(name: string): string {
  const path = join(makeTempDir('papertidy-e2e-optimize-'), fixture(name).file)
  copyFileSync(fixture(name).path, path)
  return path
}

async function open(path: string): Promise<void> {
  app = await launchApp({ args: [path] })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
  doc = (await win.evaluate(() => window.__papertidyTest?.activeDoc())) ?? ''
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

/** The next save dialog answers `path`; its title and suggested path are recorded. */
async function stubSave(path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    const g = globalThis as {
      __papertidySaveDialogs?: { title?: string | undefined; defaultPath?: string | undefined }[]
    }
    g.__papertidySaveDialogs ??= []
    dialog.showSaveDialog = (...args: unknown[]) => {
      const opts = args.find((a) => a !== null && typeof a === 'object' && 'defaultPath' in a) as
        Electron.SaveDialogOptions | undefined
      g.__papertidySaveDialogs?.push({ title: opts?.title, defaultPath: opts?.defaultPath })
      return Promise.resolve({ canceled: false, filePath: p })
    }
  }, path)
}
const saveDialogs = () =>
  app.evaluate(() => [
    ...((
      globalThis as {
        __papertidySaveDialogs?: { title?: string | undefined; defaultPath?: string | undefined }[]
      }
    ).__papertidySaveDialogs ?? [])
  ])

const edit = () => win.evaluate((id) => window.__papertidyTest?.edit(id), doc)

test('acceptance in the app: the breakdown, Balanced on a scan, the report, Save As name_optimized.pdf', async () => {
  const path = copyOf('scanPhoto')
  const original = statSync(path).size
  await open(path)
  await menu('doc-optimize')
  const dlg = win.getByTestId('optimize-dialog')
  await expect(dlg.getByTestId('optimize-breakdown-images')).toContainText('100 %')
  await expect(dlg).toContainText('The document is 9.2 MB.')
  await expect(dlg.getByTestId('optimize-preset-balanced')).toBeChecked()
  await dlg.getByTestId('optimize-go').click()

  const report = win.getByTestId('optimize-report')
  await expect(report).toBeVisible({ timeout: 60_000 })
  await expect(report).toContainText('File Size Reduced')
  await expect(report.getByTestId('optimize-report-summary')).toContainText('9.2 MB →')
  await expect(report.getByTestId('optimize-report-details')).toContainText(
    '3 images brought down to a lower resolution'
  )
  expect((await edit())?.undoLabel).toBe('Optimize')

  const out = join(dirname(path), 'scan-photo_optimized.pdf')
  await stubSave(out)
  await report.getByTestId('optimize-report-save').click()
  await expect.poll(() => existsSync(out)).toBe(true)
  const [d] = await saveDialogs()
  expect(d?.title).toBe('Save Optimized Document')
  expect(d?.defaultPath).toBe(out)
  // Much smaller; the original file is untouched and nothing overwrote it.
  expect(statSync(out).size / original).toBeLessThan(0.3)
  expect(readFileSync(path).equals(readFileSync(fixture('scanPhoto').path))).toBe(true)
  expect(readdirSync(dirname(path)).filter((f) => f.endsWith('.bak'))).toEqual([])
  await expect(win.getByRole('tab', { name: /scan-photo_optimized\.pdf/ })).toBeVisible()
})

test('never larger: a second run says so and changes nothing; undo restores the original', async () => {
  await open(copyOf('scanned'))
  await menu('doc-optimize')
  await win.getByTestId('optimize-preset-lossless').check()
  await win.getByTestId('optimize-go').click()
  const report = win.getByTestId('optimize-report')
  await expect(report).toContainText('File Size Reduced', { timeout: 30_000 })
  await report.getByTestId('optimize-report-close').click()

  await menu('doc-optimize')
  await expect(win.getByTestId('optimize-preset-lossless')).toBeChecked() // remembered
  await win.getByTestId('optimize-go').click()
  await expect(report).toContainText('Already as Small as PaperTidy Can Make It', { timeout: 30_000 })
  await expect(win.getByText('PaperTidy couldn’t make this file smaller. Nothing was changed.')).toBeVisible()
  await report.getByTestId('optimize-report-close').click()
  expect((await edit())?.undoLabel).toBe('Optimize')

  await win.evaluate((id) => window.__papertidyTest?.undo(id), doc)
  await expect.poll(async () => (await edit())?.dirty).toBe(false)
})

test('Cancel stops the job and changes nothing', async () => {
  await open(copyOf('bloated'))
  await win.evaluate(() => window.__papertidyTest?.setOptimizeDelay(10_000))
  await menu('doc-optimize')
  await win.getByTestId('optimize-go').click()
  // The progress notice's Cancel, once the dialog (with its own Cancel) has closed.
  await expect(win.getByTestId('optimize-dialog')).toHaveCount(0)
  await expect(win.getByText('Optimize…', { exact: true })).toBeVisible({ timeout: 10_000 })
  await win.getByRole('button', { name: 'Cancel' }).click()
  await expect(win.getByText('Optimize cancelled. Nothing was changed.')).toBeVisible()
  await expect(win.getByTestId('optimize-report')).toHaveCount(0)
  expect((await edit())?.dirty).toBe(false)
})

test('custom settings are checked; grayscale and the choice are remembered', async () => {
  await open(copyOf('bloated'))
  await menu('doc-optimize')
  await win.getByTestId('optimize-preset-custom').check()
  await win.getByTestId('optimize-target').fill('20')
  await expect(win.getByTestId('optimize-problem')).toContainText('50–1200')
  await expect(win.getByTestId('optimize-go')).toBeDisabled()
  await win.getByTestId('optimize-target').fill('120')
  await win.getByTestId('optimize-above').fill('160')
  await win.getByTestId('optimize-grayscale').check()
  await win.getByTestId('optimize-go').click()
  const report = win.getByTestId('optimize-report')
  await expect(report).toContainText('converted to grayscale', { timeout: 30_000 })
  await expect(report.getByTestId('optimize-skipped-bilevel')).toContainText('2 black-and-white images')
  await report.getByTestId('optimize-report-close').click()
  await menu('doc-optimize')
  await expect(win.getByTestId('optimize-preset-custom')).toBeChecked()
  await expect(win.getByTestId('optimize-target')).toHaveValue('120')
  await expect(win.getByTestId('optimize-grayscale')).toBeChecked()
})

test('a signed document asks first (Optimize rewrites the file); Cancel changes nothing', async () => {
  await open(copyOf('signed'))
  await stubMessageBox(app, 1)
  await menu('doc-optimize')
  await win.getByTestId('optimize-preset-lossless').check()
  await win.getByTestId('optimize-go').click()
  await expect.poll(async () => (await shownMessages(app)).length).toBe(1)
  expect((await shownMessages(app))[0]).toContain('rewrites the whole file')
  await expect(win.getByTestId('optimize-report')).toHaveCount(0)
  expect((await edit())?.dirty).toBe(false)
})
