import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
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
    const g = globalThis as { __papertidySuggested?: string[] }
    g.__papertidySuggested ??= []
    dialog.showSaveDialog = (...args: unknown[]) => {
      const opts = args.find((a) => a !== null && typeof a === 'object' && 'defaultPath' in a) as
        Electron.SaveDialogOptions | undefined
      g.__papertidySuggested?.push(opts?.defaultPath ?? '')
      return Promise.resolve({ canceled: false, filePath: p })
    }
  }, path)
}

test('Markdown, HTML and Word exports of a structured document', async () => {
  const dir = makeTempDir('papertidy-e2e-export-doc-')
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
    () => (globalThis as { __papertidySuggested?: string[] }).__papertidySuggested ?? []
  )
  expect(suggested.map((p) => p.split(/[\\/]/).pop())).toEqual([
    'export-structure.md',
    'export-structure.html',
    'export-structure.docx'
  ])
})

test('Word export of tables and columns (X2): Word tables with borders, merged cells and header rows', async () => {
  const dir = makeTempDir('papertidy-e2e-export-tables-')
  app = await launchApp({ args: [fixture('exportTables').path] })
  win = await app.firstWindow()
  await expect(win.getByTestId('page-indicator')).toBeVisible()
  await saveTo(join(dir, 'tables.docx'))
  await menu('file-export-docx')
  await expect(win.getByText('Exported to tables.docx')).toBeVisible({ timeout: 30_000 })
  await expect(win.getByText(/tables, columns and images/)).toBeVisible()
  const xml = documentXml(readFileSync(join(dir, 'tables.docx')))
  expect(xml.match(/<w:tbl>/g)).toHaveLength(4)
  expect(xml.match(/<w:tblBorders>/g)).toHaveLength(3)
  expect(xml).toContain('<w:gridSpan w:val="3"/>')
  expect(xml).toContain('<w:tblHeader/>')
})

/** word/document.xml from a .docx (PaperTidy's zip: stored or deflated entries). */
function documentXml(bytes: Buffer): string {
  const eocd = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  let at = bytes.readUInt32LE(eocd + 16)
  for (let k = 0; k < bytes.readUInt16LE(eocd + 10); k++) {
    const nameLen = bytes.readUInt16LE(at + 28)
    const name = bytes.subarray(at + 46, at + 46 + nameLen).toString('utf8')
    if (name === 'word/document.xml') {
      const local = bytes.readUInt32LE(at + 42)
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
      const data = bytes.subarray(start, start + bytes.readUInt32LE(at + 20))
      return (bytes.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data).toString('utf8')
    }
    at += 46 + nameLen + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32)
  }
  throw new Error('no word/document.xml')
}
