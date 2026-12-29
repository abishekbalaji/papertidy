import { randomUUID } from 'node:crypto'
import { promises as fsp, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, session, type WebContents } from 'electron'
import { printHtml, type PrintOptions, type SheetPage } from '@shared/pages/print'
import { insideFolder } from '../files/folder-check'
import { underTest } from '../app/under-test'

/**
 * Printing (M17, D-040). The renderer sends each page (SVG or PNG, made in
 * a job worker) into a private temporary folder; PaperTidy lays the sheets out
 * as HTML (`printHtml`) and prints them from a hidden, sandboxed window
 * with no scripts, in a throwaway session that loads only the job's files,
 * through `webContents.print`: to the chosen printer without a dialog, or
 * with the system's dialog. `PAPERTIDY_E2E_PRINT=<folder>` (tests) prints
 * through `printToPDF` instead, the same Chromium pipeline, writing the PDF
 * and the options it would have sent.
 */

export interface PrinterChoice {
  readonly name: string
  readonly displayName: string
  readonly isDefault: boolean
}

export type PrintRunResult =
  { readonly ok: true } | { readonly ok: false; readonly cancelled: boolean; readonly message: string }

interface Job {
  readonly dir: string
  /** By page index; a gap until that page arrives. */
  readonly pages: (SheetPage | undefined)[]
  win: BrowserWindow | null
  cancelled: boolean
}

const LOAD_TIMEOUT_MS = 120_000
const MAX_PAGE_BYTES = 300 * 1024 * 1024
const TEST_FOLDER = (): string | undefined => (underTest && process.env.PAPERTIDY_E2E_PRINT) || undefined

export class PrintJobs {
  private readonly jobs = new Map<string, Job>()
  private root: string | null = null
  private tests = 0

  async printers(sender: WebContents): Promise<PrinterChoice[]> {
    if (TEST_FOLDER())
      return [
        { name: 'PaperTidy Test Printer', displayName: 'PaperTidy Test Printer', isDefault: true },
        { name: 'Office Laser', displayName: 'Office Laser', isDefault: false }
      ]
    const list = await sender.getPrintersAsync()
    return list.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      // Not in Electron 44's typings everywhere: some systems report it, in the object or its options.
      isDefault:
        (p as { isDefault?: boolean }).isDefault === true ||
        (p.options as Record<string, string> | undefined)?.['is-default'] === 'true'
    }))
  }

  begin(): string {
    this.root ??= mkdtempSync(join(tmpdir(), 'papertidy-print-'))
    const id = randomUUID()
    const dir = join(this.root, id)
    this.jobs.set(id, { dir, pages: [], win: null, cancelled: false })
    return id
  }

  async page(
    id: string,
    index: number,
    kind: 'svg' | 'png',
    data: string | ArrayBuffer,
    width: number,
    height: number
  ): Promise<void> {
    const job = this.jobs.get(id)
    if (!job || job.cancelled) throw new Error('No such print job')
    if (!Number.isInteger(index) || index < 0 || index > 100_000) throw new Error('Bad page')
    if (!(width > 0 && height > 0 && width < 20_000 && height < 20_000)) throw new Error('Bad page size')
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : new Uint8Array(data)
    if (bytes.byteLength > MAX_PAGE_BYTES) throw new Error('Page too large')
    if (kind === 'svg' && typeof data !== 'string') throw new Error('Bad page')
    await fsp.mkdir(job.dir, { recursive: true })
    const file = `p${index}.${kind}`
    await fsp.writeFile(join(job.dir, file), bytes)
    job.pages[index] = { file, width, height }
  }

  /** Prints the job's sheets, then removes its files. */
  async run(id: string, options: PrintOptions, system: boolean): Promise<PrintRunResult> {
    const job = this.jobs.get(id)
    if (!job) return { ok: false, cancelled: false, message: 'Nothing to print.' }
    try {
      const pages = job.pages.filter((p): p is SheetPage => p !== undefined)
      if (pages.length === 0) return { ok: false, cancelled: false, message: 'Nothing to print.' }
      const html = join(job.dir, 'sheets.html')
      await fsp.writeFile(html, printHtml(pages, options))
      if (stopped(job)) return cancelled()
      const win = this.window(job.dir)
      job.win = win
      await Promise.race([
        win.loadFile(html),
        new Promise((_, reject) =>
          setTimeout(() => {
            reject(new Error('The pages took too long to lay out.'))
          }, LOAD_TIMEOUT_MS)
        )
      ])
      if (stopped(job)) return cancelled()
      const out = TEST_FOLDER()
      if (out) return await this.toTestPdf(win, out, options, system)
      return await new Promise<PrintRunResult>((resolve) => {
        win.webContents.print(
          {
            silent: !system,
            ...(options.printer ? { deviceName: options.printer } : {}),
            copies: options.copies,
            collate: options.collate,
            color: !options.grayscale,
            landscape: options.landscape,
            pageSize: options.paper,
            margins: { marginType: 'none' },
            printBackground: true
          },
          (success, reason) => {
            // "cancelled": the system dialog's Cancel.
            if (success) resolve({ ok: true })
            else
              resolve({
                ok: false,
                cancelled: /cancel/i.test(reason),
                message: reason || 'The printer didn’t take the job.'
              })
          }
        )
      })
    } catch (err) {
      if (stopped(job)) return cancelled()
      return { ok: false, cancelled: false, message: err instanceof Error ? err.message : String(err) }
    } finally {
      job.win?.destroy()
      this.jobs.delete(id)
      await fsp.rm(job.dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Stops a job that hasn't reached the printer yet. */
  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.cancelled = true
    job.win?.destroy()
    job.win = null
  }

  /** Removes what's left when PaperTidy quits. */
  clean(): void {
    if (!this.root) return
    try {
      rmSync(this.root, { recursive: true, force: true })
    } catch {
      // A file still open by the spooler: the system's temp cleanup will get it.
    }
    this.root = null
  }

  private window(dir: string): BrowserWindow {
    const ses = session.fromPartition(`papertidy-print-${randomUUID()}`, { cache: false })
    ses.webRequest.onBeforeRequest((details, cb) => {
      cb({ cancel: !(details.url.startsWith('file:') && insideFolder(details.url, dir)) })
    })
    ses.setPermissionRequestHandler((_wc, _perm, cb) => {
      cb(false)
    })
    const win = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: {
        session: ses,
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => {
      e.preventDefault()
    })
    return win
  }

  private async toTestPdf(
    win: BrowserWindow,
    out: string,
    o: PrintOptions,
    system: boolean
  ): Promise<PrintRunResult> {
    const n = ++this.tests
    const pdf = await win.webContents.printToPDF({
      pageSize: o.paper,
      landscape: o.landscape,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      printBackground: true,
      preferCSSPageSize: true
    })
    await fsp.mkdir(out, { recursive: true })
    await fsp.writeFile(join(out, `print-${n}.pdf`), pdf)
    await fsp.writeFile(join(out, `print-${n}.json`), JSON.stringify({ options: o, system }, null, 2))
    return { ok: true }
  }
}

export const printJobs = new PrintJobs()

/** Read through a call: Cancel sets it while `run` awaits. */
const stopped = (job: Job): boolean => job.cancelled

function cancelled(): PrintRunResult {
  return { ok: false, cancelled: true, message: 'Printing was cancelled.' }
}
