import { promises as fsp } from 'node:fs'
import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron'
import { scanFonts, systemFontDirs } from '../services/font-catalog'
import type { SystemFontInfo } from '@shared/text/fonts'
import { type Ipc, IpcArgError, expectString } from './context'

/** Font collections with CJK can be tens of megabytes; nothing real is bigger. */
const MAX_FONT_BYTES = 96 * 1024 * 1024

/** System fonts and OCR languages. */
export function registerResources({ deps, handle }: Ipc): void {
  // System fonts (M8): scanned once; only files from that scan, and only embeddable ones, can be read.
  let systemFonts: Promise<SystemFontInfo[]> | null = null
  const listFonts = (): Promise<SystemFontInfo[]> => {
    systemFonts ??= scanFonts(systemFontDirs(process.platform)).catch(() => [])
    return systemFonts
  }
  handle('fonts:system', () => listFonts())
  handle('fonts:read', async (_e, path) => {
    const p = expectString(path)
    const known = (await listFonts()).some((f) => f.path === p && f.embeddable)
    if (!known) throw new IpcArgError('Not a font PaperTidy may use')
    const st = await fsp.stat(p)
    if (st.size > MAX_FONT_BYTES) throw new IpcArgError('That font file is too large')
    const buf = await fsp.readFile(p)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })
  handle('ocr:listModels', () => deps.ocrModels.list())
  handle('ocr:importModel', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: 'Add an OCR Language',
      properties: ['openFile'],
      filters: [{ name: 'Tesseract language data', extensions: ['traineddata', 'gz'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    return deps.ocrModels.import(path)
  })
  handle('ocr:removeModel', async (_e, code) => {
    await deps.ocrModels.remove(expectString(code))
    return undefined
  })
}
