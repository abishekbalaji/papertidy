import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { BrowserWindow, session } from 'electron'
import type { HtmlPdfOptions } from '@shared/convert/convert'
import { insideFolder } from '../files/folder-check'
import { allowedFromPage } from '../security/net-address'

/**
 * HTML to PDF (M14, D-037): the page is laid out in a hidden, sandboxed
 * window in a throwaway in-memory session, then printed with printToPDF.
 * - A local file: scripts off, and only files from its own folder load
 *   (nothing from the network: rule 7).
 * - A web page (an address the user typed): the network and the page's
 *   scripts are allowed, but no local files; pop-ups, downloads and
 *   permissions (requests and checks) are refused. A page on the internet
 *   can't reach this computer or the local network (net-address.ts).
 * Cancel destroys the window.
 */

const LOAD_TIMEOUT_MS = 60_000
/** A web page gets a moment after loading for late layout (fonts, images). */
const SETTLE_MS = 800

export class ConvertError extends Error {
  constructor(
    message: string,
    readonly cancelled = false
  ) {
    super(message)
  }
}

export async function htmlToPdf(
  source: { readonly kind: 'file'; readonly path: string } | { readonly kind: 'url'; readonly url: string },
  options: HtmlPdfOptions,
  signal: AbortSignal
): Promise<Uint8Array> {
  const ses = session.fromPartition(`papertidy-convert-${randomUUID()}`, { cache: false })
  const local = source.kind === 'file'
  // The one user of the network gets there as the system's other programs do (PaperTidy itself uses no proxy: D-052).
  if (!local) await ses.setProxy({ mode: 'system' })
  const dir = local ? dirname(source.path) : ''
  const blocked: string[] = []
  ses.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url
    const ok = local
      ? u.startsWith('file:') && insideFolder(u, dir)
      : (/^https?:/i.test(u) && allowedFromPage(source.url, u)) || u.startsWith('data:')
    if (!ok) blocked.push(u)
    cb({ cancel: !ok })
  })
  ses.setPermissionRequestHandler((_wc, _perm, cb) => {
    cb(false)
  })
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (e) => {
    e.preventDefault()
  })
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 1400,
    webPreferences: {
      session: ses,
      javascript: !local,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const stop = (): void => {
    if (!win.isDestroyed()) win.destroy()
  }
  signal.addEventListener('abort', stop)
  try {
    const load = local ? win.loadFile(source.path) : win.loadURL(source.url)
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new ConvertError('The page took too long to load.'))
      }, LOAD_TIMEOUT_MS)
    })
    try {
      await Promise.race([load, timeout])
    } catch (err) {
      if (signal.aborted) throw new ConvertError('Cancelled.', true)
      if (err instanceof ConvertError) throw err
      throw new ConvertError(
        local ? 'PaperTidy couldn’t open that HTML file.' : 'PaperTidy couldn’t load that page.'
      )
    } finally {
      clearTimeout(timer)
    }
    if (!local) await new Promise((r) => setTimeout(r, SETTLE_MS))
    if (signal.aborted || win.isDestroyed()) throw new ConvertError('Cancelled.', true)
    const pdf = await win.webContents.printToPDF({
      pageSize: options.pageSize,
      landscape: options.landscape,
      printBackground: options.background,
      // Electron's margins are in inches; left out, they are its default print margins.
      ...(options.margins === 'none' ? { margins: { top: 0, bottom: 0, left: 0, right: 0 } } : {})
    })
    return new Uint8Array(pdf)
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
    void ses.clearStorageData()
  }
}
