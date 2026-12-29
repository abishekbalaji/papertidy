import { copyFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import { launchApp, makeTempDir } from './launch'

// Into PDF from HTML (a local file; a web page by address) and from Office
// files through LibreOffice (M14). The web page is served from this test
// (nothing goes to the internet); LibreOffice is a stand-in script.

let app: ElectronApplication
let win: Page
let server: Server | null = null

test.afterEach(async () => {
  await app.close().catch(() => undefined)
  server?.close()
  server = null
})

async function start(env: Record<string, string> = {}): Promise<void> {
  app = await launchApp({ env })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1300, height: 900 })
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
}

async function menu(id: string): Promise<void> {
  await app.evaluate(({ Menu }, itemId) => {
    const click = Menu.getApplicationMenu()?.getMenuItemById(itemId)?.click as (() => void) | undefined
    if (!click) throw new Error(itemId)
    click()
  }, id)
}

async function openDialogAnswers(path: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [p] })
  }, path)
}

const found = (needle: string): Promise<number> =>
  win.evaluate(async (n) => {
    const id = window.__papertidyTest?.activeDoc() ?? ''
    const r = await window.__papertidyTest?.search(id, n, 0, 1)
    return r?.ok ? r.value.length : -1
  }, needle)

const PAGE = (
  extra: string
): string => `<!doctype html><html><head><meta charset="utf-8"><title>T</title></head>
<body><h1>Hello Folio</h1><p>Converted from HTML.</p>${extra}
<script>document.body.insertAdjacentHTML('beforeend', '<p>SCRIPT RAN</p>')</script></body></html>`

test('a local HTML file: laid out offline, scripts don’t run, opened as a new PDF', async () => {
  const dir = makeTempDir('papertidy-e2e-html-')
  copyFileSync(join(GENERATED_DIR, 'images', 'sample.png'), join(dir, 'local.png'))
  writeFileSync(join(dir, 'page.html'), PAGE('<img src="local.png"><img src="https://example.com/x.png">'))
  await start()
  await menu('file-html-to-pdf')
  const dlg = win.getByTestId('html-dialog')
  await dlg.getByTestId('html-page-size').selectOption('Letter')
  await openDialogAnswers(join(dir, 'page.html'))
  await dlg.getByTestId('html-go').click()
  await expect(win.getByRole('tab', { name: /page\.pdf/ })).toBeVisible({ timeout: 30_000 })
  expect(await found('Hello Folio')).toBe(1)
  expect(await found('SCRIPT RAN')).toBe(0)
  const sizes = await win.evaluate(async () => {
    const r = await window.__papertidyTest?.pageSizes(window.__papertidyTest.activeDoc() ?? '')
    return r?.ok ? r.value.map((s) => [Math.round(s.width), Math.round(s.height)]) : []
  })
  expect(sizes[0]).toEqual([612, 792])
})

test('a web page by address: its scripts run, local files stay out of reach; bad addresses are refused', async () => {
  const secret = join(makeTempDir('papertidy-e2e-secret-'), 'secret.html')
  writeFileSync(secret, '<p>TOP SECRET LOCAL TEXT</p>')
  const requests: string[] = []
  server = createServer((req, res) => {
    requests.push(req.url ?? '')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(PAGE(`<iframe src="${pathToFileURL(secret).href}"></iframe>`))
  })
  await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  await start()
  await menu('file-url-to-pdf')
  const dlg = win.getByTestId('html-dialog')
  await dlg.getByTestId('html-url').fill('file:///etc/passwd')
  await expect(dlg.getByTestId('html-problem')).toHaveText('Enter a web address (http or https).')
  await expect(dlg.getByTestId('html-go')).toBeDisabled()
  await dlg.getByTestId('html-url').fill(`http://127.0.0.1:${port}/article`)
  await dlg.getByTestId('html-go').click()
  await expect(win.getByRole('tab', { name: /127\.0\.0\.1\.pdf/ })).toBeVisible({ timeout: 30_000 })
  expect(requests).toContain('/article')
  expect(await found('Hello Folio')).toBe(1)
  expect(await found('SCRIPT RAN')).toBe(1)
  // The page's local file was refused: its text isn't in the PDF.
  expect(await found('TOP SECRET LOCAL TEXT')).toBe(0)
})

test('an Office file through LibreOffice (the stand-in); without it, PaperTidy says what to install', async () => {
  const dir = makeTempDir('papertidy-e2e-office-')
  writeFileSync(join(dir, 'report.docx'), 'not really Word')
  await start({ PAPERTIDY_SOFFICE: join(__dirname, '../fixtures/fake-soffice.cjs') })
  await openDialogAnswers(join(dir, 'report.docx'))
  await menu('file-office-to-pdf')
  await expect(win.getByRole('tab', { name: /report\.pdf/ })).toBeVisible({ timeout: 30_000 })
  expect(await found('Converted report.docx')).toBe(1)
  await app.close()

  await start({ PAPERTIDY_SOFFICE: join(dir, 'no-such-soffice') })
  await menu('file-office-to-pdf')
  await expect(win.getByTestId('no-office-dialog')).toContainText('LibreOffice')
  await win.getByTestId('no-office-close').click()
  await expect(win.getByTestId('no-office-dialog')).toHaveCount(0)
})
