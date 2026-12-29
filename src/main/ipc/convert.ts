import { ConvertError, htmlToPdf } from '../services/html-to-pdf'
import { convertOffice, findSoffice, OFFICE_EXTENSIONS, OfficeError } from '../services/office'
import { sanitizeHtmlPdfOptions, webAddress } from '@shared/convert/convert'
import { basename, extname } from 'node:path'
import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron'
import { underTest } from '../app/under-test'
import { type Ipc, expectString } from './context'

/** PAPERTIDY_SOFFICE (a program to run instead of LibreOffice) counts only under test. */
const OFFICE_ENV: NodeJS.ProcessEnv = underTest ? process.env : { ...process.env, PAPERTIDY_SOFFICE: '' }

/** Web pages, HTML and Office files into PDFs. */
export function registerConvert({ deps, handle }: Ipc): void {
  const { grants } = deps

  /** Conversions running, by the renderer's job id (Cancel aborts them). */
  const conversions = new Map<string, AbortController>()
  const startConversion = (jobId: unknown): AbortController => {
    const id = expectString(jobId).slice(0, 100)
    const c = new AbortController()
    conversions.set(id, c)
    return c
  }

  handle('convert:cancel', (_e, jobId) => {
    conversions.get(expectString(jobId))?.abort()
    return undefined
  })
  handle('convert:htmlToPdf', async (event, jobId, source, options) => {
    const opts = sanitizeHtmlPdfOptions(options)
    const src = source !== null && typeof source === 'object' ? (source as Record<string, unknown>) : {}
    let target: { kind: 'file'; path: string } | { kind: 'url'; url: string }
    let name: string
    if (src['kind'] === 'url') {
      const url = webAddress(typeof src['url'] === 'string' ? src['url'] : '')
      if (!url) return { ok: false, cancelled: false, message: 'That isn’t a web address (http or https).' }
      target = { kind: 'url', url }
      name = `${new URL(url).hostname}.pdf`
    } else {
      const win = BrowserWindow.fromWebContents(event.sender)
      const dlg: OpenDialogOptions = {
        title: 'Create PDF from HTML File',
        properties: ['openFile'],
        filters: [{ name: 'Web pages', extensions: ['html', 'htm', 'xhtml'] }]
      }
      const res = win ? await dialog.showOpenDialog(win, dlg) : await dialog.showOpenDialog(dlg)
      const path = res.filePaths[0]
      if (res.canceled || !path) return null
      target = { kind: 'file', path }
      name = `${basename(path, extname(path))}.pdf`
    }
    const c = startConversion(jobId)
    try {
      const bytes = await htmlToPdf(target, opts, c.signal)
      return {
        ok: true,
        name,
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      }
    } catch (err) {
      const cancelled = c.signal.aborted || (err instanceof ConvertError && err.cancelled)
      return { ok: false, cancelled, message: err instanceof Error ? err.message : String(err) }
    } finally {
      conversions.delete(expectString(jobId).slice(0, 100))
    }
  })
  handle('convert:officeAvailable', async () => (await findSoffice(OFFICE_ENV)) !== null)
  handle('convert:officeFileToPdf', async (_e, jobId, fileId) => {
    const h = grants.get(expectString(fileId))
    const ext = h ? extname(h.path).slice(1).toLowerCase() : ''
    if (!h || !(OFFICE_EXTENSIONS as readonly string[]).includes(ext))
      return { ok: false, cancelled: false, message: 'Not an Office document PaperTidy can convert.' }
    const soffice = await findSoffice(OFFICE_ENV)
    if (!soffice)
      return {
        ok: false,
        cancelled: false,
        message: 'Office documents need LibreOffice, which isn’t installed.'
      }
    const c = startConversion(jobId)
    try {
      const bytes = await convertOffice(soffice, h.path, c.signal)
      return {
        ok: true,
        name: `${basename(h.path, extname(h.path))}.pdf`,
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      }
    } catch (err) {
      const cancelled = c.signal.aborted || (err instanceof OfficeError && err.cancelled)
      return { ok: false, cancelled, message: err instanceof Error ? err.message : String(err) }
    } finally {
      conversions.delete(expectString(jobId).slice(0, 100))
    }
  })
  handle('convert:officeToPdf', async (event, jobId) => {
    const soffice = await findSoffice(OFFICE_ENV)
    if (!soffice) return { ok: false, cancelled: false, message: 'LibreOffice isn’t installed.' }
    const win = BrowserWindow.fromWebContents(event.sender)
    const dlg: OpenDialogOptions = {
      title: 'Create PDF from Office File',
      properties: ['openFile'],
      filters: [{ name: 'Office documents', extensions: [...OFFICE_EXTENSIONS] }]
    }
    const res = win ? await dialog.showOpenDialog(win, dlg) : await dialog.showOpenDialog(dlg)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    const c = startConversion(jobId)
    try {
      const bytes = await convertOffice(soffice, path, c.signal)
      return {
        ok: true,
        name: `${basename(path, extname(path))}.pdf`,
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      }
    } catch (err) {
      const cancelled = c.signal.aborted || (err instanceof OfficeError && err.cancelled)
      return { ok: false, cancelled, message: err instanceof Error ? err.message : String(err) }
    } finally {
      conversions.delete(expectString(jobId).slice(0, 100))
    }
  })
}
