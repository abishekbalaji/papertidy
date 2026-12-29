import { OFFICE_EXTENSIONS } from '../services/office'
import { BROWSER_IMAGE_TYPES, MUPDF_IMAGE_TYPES } from '@shared/convert/convert'
import { promises as fsp } from 'node:fs'
import { extname, isAbsolute } from 'node:path'
import {
  BrowserWindow,
  clipboard,
  dialog,
  shell,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import type { FileHandle, SaveResult } from '@shared/ipc'
import { writeFileAtomic } from '../files/atomic-write'
import { describeSaveError } from '../files/save-errors'
import { suggestedSavePath } from '../files/save-paths'
import { sanitizeSavedView } from '../stores/view-state-store'
import { type Ipc, PDF_FILTERS, expectString, expectArrayBuffer, isFile } from './context'

/** Opening, reading and saving the files the user chose. */
export function registerFiles({ deps, handle }: Ipc): void {
  const { grants, recent, settings } = deps

  async function grantAndRemember(path: string): Promise<FileHandle> {
    const h = grants.grant(path)
    await recent.add(h.path, settings.get().recentFilesLimit)
    deps.onRecentChanged()
    return h
  }

  handle('files:openDialog', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = { properties: ['openFile', 'multiSelections'], filters: PDF_FILTERS }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled) return []
    return Promise.all(res.filePaths.map(grantAndRemember))
  })

  handle('files:takePending', () => deps.intake.takePending())

  handle('files:grantDropped', async (_e, path, asSource) => {
    const p = expectString(path)
    if (!isAbsolute(p) || extname(p).toLowerCase() !== '.pdf') return null
    if (!(await isFile(p))) return null
    return asSource === true ? grants.grant(p) : grantAndRemember(p)
  })

  handle('files:choosePdfs', async (event, title, multiple) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: expectString(title).slice(0, 100),
      properties: multiple === true ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: PDF_FILTERS
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled) return []
    return res.filePaths.map((p) => grants.grant(p))
  })

  handle('files:chooseAttachments', async (event, title) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: expectString(title).slice(0, 100),
      properties: ['openFile', 'multiSelections']
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled) return []
    const out: { handle: FileHandle; size: number; modified: number }[] = []
    for (const p of res.filePaths) {
      const st = await fsp.stat(p)
      if (st.isFile()) out.push({ handle: grants.grant(p), size: st.size, modified: st.mtimeMs })
    }
    return out
  })

  handle('files:grantDroppedAttachment', async (_e, path) => {
    const p = expectString(path)
    if (!isAbsolute(p)) return null
    const st = await fsp.stat(p).catch(() => null)
    if (!st?.isFile()) return null
    return { handle: grants.grant(p), size: st.size, modified: st.mtimeMs }
  })

  handle('files:chooseMergeInputs', async (event, title) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const images = [...MUPDF_IMAGE_TYPES, ...BROWSER_IMAGE_TYPES]
    const opts: OpenDialogOptions = {
      title: expectString(title).slice(0, 100),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'PDFs, images and Office documents', extensions: ['pdf', ...images, ...OFFICE_EXTENSIONS] },
        { name: 'PDF documents', extensions: ['pdf'] },
        { name: 'Images', extensions: images },
        { name: 'Office documents (with LibreOffice)', extensions: [...OFFICE_EXTENSIONS] }
      ]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled) return []
    return res.filePaths.map((p) => grants.grant(p))
  })
  handle('files:chooseImages', async (event, title) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: expectString(title).slice(0, 100),
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Images',
          extensions: ['png', 'jpg', 'jpeg', 'jp2', 'jpx', 'j2k', 'tif', 'tiff', 'bmp', 'gif', 'webp']
        }
      ]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled) return []
    return res.filePaths.map((p) => grants.grant(p))
  })

  // Electron 44's clipboard is the W3C-style async API (no readImage): images come as image/png items.
  handle('clipboard:readImage', async () => {
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue
      const blob = await item.getType('image/png')
      return blob instanceof Blob ? await blob.arrayBuffer() : null
    }
    return null
  })

  handle('files:openRecent', async (_e, path) => {
    const p = expectString(path)
    if (!recent.has(p) || !(await isFile(p))) return null
    return grantAndRemember(p)
  })

  handle('files:read', async (_e, id) => {
    const h = grants.get(expectString(id))
    if (!h) throw new Error('File was not opened through PaperTidy')
    const buf = await fsp.readFile(h.path)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })

  handle('files:reveal', (_e, id) => {
    const h = grants.get(expectString(id))
    if (h) shell.showItemInFolder(h.path)
    return undefined
  })
  handle('files:save', async (_e, id, bytes, opts) => {
    const h = grants.get(expectString(id))
    if (!h) return { ok: false, code: 'NOT_GRANTED', message: 'File was not opened through PaperTidy' }
    const backup = !(
      opts !== null &&
      typeof opts === 'object' &&
      (opts as { backup?: unknown }).backup === false
    )
    return saveTo(h, expectArrayBuffer(bytes), backup)
  })

  handle('files:chooseSavePath', async (event, currentId, purpose, suggestedName) => {
    const copy = purpose === 'saveCopy'
    const redacted = purpose === 'saveRedacted'
    const optimized = purpose === 'saveOptimized'
    const current = typeof currentId === 'string' ? grants.get(currentId) : undefined
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: SaveDialogOptions = {
      title: copy
        ? 'Save a Copy'
        : redacted
          ? 'Save Redacted Document'
          : optimized
            ? 'Save Optimized Document'
            : 'Save As',
      defaultPath: suggestedSavePath(
        current?.path ?? null,
        copy ? 'copy' : redacted ? 'redacted' : optimized ? 'optimized' : 'same',
        typeof suggestedName === 'string' ? suggestedName : undefined
      ),
      filters: PDF_FILTERS
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    const path = extname(res.filePath) ? res.filePath : `${res.filePath}.pdf`
    return grants.grant(path)
  })

  handle('viewState:get', (_e, id) => {
    const h = grants.get(expectString(id))
    return h ? deps.viewState.get(h.path) : null
  })
  handle('viewState:set', async (_e, id, view) => {
    const h = grants.get(expectString(id))
    const v = sanitizeSavedView(view)
    if (h && v) await deps.viewState.set(h.path, v)
    return undefined
  })
  handle('files:watch', async (_e, ids) => {
    const list = Array.isArray(ids) ? ids : []
    const paths = list.flatMap((id) => {
      const h = typeof id === 'string' ? grants.get(id) : undefined
      return h ? [h.path] : []
    })
    await deps.watcher.watch(paths)
    return undefined
  })
  handle('dialog:confirmExternalChange', async (event, name) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: MessageBoxOptions = {
      type: 'warning',
      title: 'File changed',
      message: `“${expectString(name).slice(0, 200)}” was changed by another program.`,
      detail:
        'Reload it to see those changes. Your unsaved changes in PaperTidy will be lost. ' +
        'Or keep PaperTidy’s version; saving it will replace the other changes.',
      buttons: ['Reload', 'Keep PaperTidy’s Version'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }
    const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    return res.response === 0 ? 'reload' : 'keep'
  })

  async function saveTo(h: FileHandle, bytes: ArrayBuffer, backup = true): Promise<SaveResult> {
    try {
      // PaperTidy's own write: not an outside change.
      const { backupPath } = await deps.watcher.writing(h.path, () =>
        writeFileAtomic(h.path, new Uint8Array(bytes), {
          keepBackup: backup && settings.get().keepBackupOnSave
        })
      )
      // The thumbnail showed the file as it was: it may have been redacted or protected since.
      await deps.thumbnails.remove(h.path).catch(() => undefined)
      await recent.add(h.path, settings.get().recentFilesLimit)
      deps.onRecentChanged()
      return { ok: true, handle: h, backupPath }
    } catch (err) {
      return { ok: false, ...describeSaveError(err) }
    }
  }
}
