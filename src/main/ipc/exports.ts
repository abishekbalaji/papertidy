import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { basename } from 'node:path'
import {
  BrowserWindow,
  clipboard,
  dialog,
  shell,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { mayOpen } from '@shared/document/structure'
import { attachmentTemp, safeFileName } from '../files/attachment-files'
import { writeFileAtomic } from '../files/atomic-write'
import { describeSaveError } from '../files/save-errors'
import { type Ipc, IpcArgError, expectString, expectArrayBuffer } from './context'

/** Text, data and attachments: out to paths the user picked, and in. */
export function registerExports({ handle }: Ipc): void {
  // Export Text targets: only paths the user picked in a save dialog.
  const textTargets = new Map<string, string>()
  handle('files:chooseTextPath', async (event, suggestedName, kind) => {
    const k =
      kind === 'md' || kind === 'html' || kind === 'docx' || kind === 'xfdf' || kind === 'formdata'
        ? kind
        : 'txt'
    const win = BrowserWindow.fromWebContents(event.sender)
    const filters = {
      md: [{ name: 'Markdown', extensions: ['md'] }],
      html: [{ name: 'HTML', extensions: ['html', 'htm'] }],
      docx: [{ name: 'Word document', extensions: ['docx'] }],
      xfdf: [{ name: 'XFDF', extensions: ['xfdf'] }],
      formdata: [
        { name: 'FDF form data', extensions: ['fdf'] },
        { name: 'XFDF form data', extensions: ['xfdf'] },
        { name: 'JSON', extensions: ['json'] }
      ],
      txt: [{ name: 'Text', extensions: ['txt'] }]
    }
    const opts: SaveDialogOptions = { defaultPath: expectString(suggestedName), filters: filters[k] }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    const id = randomUUID()
    textTargets.set(id, res.filePath)
    return { id, name: basename(res.filePath) }
  })
  handle('files:openFormData', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: 'Import Form Data',
      properties: ['openFile'],
      filters: [{ name: 'Form data (FDF, XFDF, JSON)', extensions: ['fdf', 'xfdf', 'json', 'xml'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    try {
      const st = await fsp.stat(path)
      if (st.size > 20 * 1024 * 1024) return { error: 'That file is too large for form data (over 20 MB).' }
      const buf = await fsp.readFile(path)
      return {
        name: basename(path),
        bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'The file could not be read.' }
    }
  })

  handle('files:openXfdf', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: 'Import Annotations',
      properties: ['openFile'],
      filters: [{ name: 'XFDF annotations', extensions: ['xfdf', 'xml'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    try {
      const st = await fsp.stat(path)
      if (st.size > 20 * 1024 * 1024) return { error: 'That file is too large for annotations (over 20 MB).' }
      return { name: basename(path), text: await fsp.readFile(path, 'utf8') }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'The file could not be read.' }
    }
  })
  handle('files:writeTextTo', async (_e, id, text) => {
    const path = textTargets.get(expectString(id))
    if (!path || typeof text !== 'string') {
      return { ok: false, code: 'NOT_GRANTED', message: 'No export location was chosen.' }
    }
    textTargets.delete(id as string)
    try {
      await writeFileAtomic(path, Buffer.from(text, 'utf8'), { keepBackup: false })
      return { ok: true, path }
    } catch (err) {
      return { ok: false, ...describeSaveError(err) }
    }
  })

  handle('files:chooseAttachmentPath', async (event, name) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: SaveDialogOptions = { defaultPath: safeFileName(expectString(name)) }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    const id = randomUUID()
    textTargets.set(id, res.filePath)
    return { id, name: basename(res.filePath) }
  })

  handle('files:openAttachment', async (_e, name, bytes) => {
    const safe = safeFileName(expectString(name))
    // Checked again here: the renderer's word isn't enough to run something.
    if (!mayOpen(safe))
      return {
        ok: false,
        message: 'PaperTidy only opens documents, pictures, audio and video. Save it instead.'
      }
    const path = await attachmentTemp.write(safe, new Uint8Array(expectArrayBuffer(bytes)))
    const err = await shell.openPath(path)
    return err ? { ok: false, message: err } : { ok: true }
  })

  handle('files:writeBytesTo', async (_e, id, bytes) => {
    const path = textTargets.get(expectString(id))
    if (!path || !(bytes instanceof ArrayBuffer)) {
      return { ok: false, code: 'NOT_GRANTED', message: 'No export location was chosen.' }
    }
    textTargets.delete(id as string)
    try {
      await writeFileAtomic(path, new Uint8Array(bytes), { keepBackup: false })
      return { ok: true, path }
    } catch (err) {
      return { ok: false, ...describeSaveError(err) }
    }
  })

  handle('clipboard:writeText', async (_e, text) => {
    if (typeof text !== 'string' || text.length > 50_000_000) throw new IpcArgError('Expected text')
    await clipboard.writeText(text)
    return undefined
  })
}
