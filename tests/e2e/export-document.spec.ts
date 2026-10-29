import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// File > Export > Markdown / HTML / Word (M14): the document reflowed.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

/** The next save dialog answers `path`; its suggested name is recorded. */
async function saveTo(path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    const g = globalThis as { __folioSuggested?: string[] }
    g.__folioSuggested ??= []
    dialog.showSaveDialog = (...args: unknown[]) => {
      const opts = args.find((a) => a !== null && typeof a === 'object' && 'defaultPath' in a) as
        Electron.SaveDialogOptions | undefined
      g.__folioSuggested?.push(opts?.defaultPath ?? '')
      return Promise.resolve({ canceled: false, filePath: p })
    }
  }, path)
}

test('Markdown, HTML and Word exports of a structured document', async () => {
  const dir = makeTempDir('folio-e2e-export-doc-')
  app = await launchApp({ args: [fixture('exportStructure').path] })
  win = await app.firstWindow()
  await expect(win.getByTestId('page-indicator')).toBeVisible()

  await saveTo(join(dir, 'out.md'))
  await menu('file-export-md')
  await expect(win.getByText('Exported to out.md')).toBeVisible({ timeout: 30_000 })
  const md = readFileSync(join(dir, 'out.md'), 'utf8')
  expect(md).toContain('# Folio Export Test')
  expect(md).toContain('## Introduction')
  expect(md).toContain('- First item')

  await saveTo(join(dir, 'out.html'))
  await menu('file-export-html')
  await expect(win.getByText('Exported to out.html')).toBeVisible({ timeout: 30_000 })
  const html = readFileSync(join(dir, 'out.html'), 'utf8')
  expect(html).toContain('<h2>Introduction</h2>')
  expect(html).toContain('data:image/png;base64,')

  await saveTo(join(dir, 'out.docx'))
  await menu('file-export-docx')
  await expect(win.getByText('Exported to out.docx')).toBeVisible({ timeout: 30_000 })
  await expect(win.getByText(/Experimental: text, headings/)).toBeVisible()
  const docx = readFileSync(join(dir, 'out.docx'))
  expect(docx.subarray(0, 2).toString('latin1')).toBe('PK')
  expect(docx.includes(Buffer.from('word/document.xml'))).toBe(true)

  const suggested = await app.evaluate(
    () => (globalThis as { __folioSuggested?: string[] }).__folioSuggested ?? []
  )
  expect(suggested.map((p) => p.split(/[\\/]/).pop())).toEqual([
    'export-structure.md',
    'export-structure.html',
    'export-structure.docx'
  ])
})
