import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import {
  BrowserWindow,
  dialog,
  shell,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { safeFileName } from '../files/attachment-files'
import { ACTION_FILE_EXTENSION, actionFileText, readActionFile } from '@shared/automation/actions'
import { writeFileAtomic } from '../files/atomic-write'
import { existingNames, isPlainPdfName, parseOutputFiles, writeOutputs } from '../files/folder-output'
import { pdfsIn } from '../files/batch-files'
import { FolderWatch } from '../files/folder-watch'
import { samePath } from '../stores/recent-files'
import { type Ipc, PDF_FILTERS, expectString, expectArrayBuffer, sendToRenderer } from './context'

/** Actions, batch runs, watch folders and other output into folders the user chose. */
export function registerAutomation({ deps, handle }: Ipc): void {
  const { grants } = deps

  /** Folders the user chose this run (split output), by id. */
  const folders = new Map<string, string>()
  handle('files:chooseFolder', async (event, title) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: expectString(title).slice(0, 100),
      properties: ['openDirectory', 'createDirectory']
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const dir = res.filePaths[0]
    if (res.canceled || !dir) return null
    const id = randomUUID()
    folders.set(id, dir)
    return { id, name: basename(dir) || dir }
  })

  handle('batch:chooseInputs', async (event, kind, recursive) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const folder = kind === 'folder'
    const opts: OpenDialogOptions = folder
      ? { title: 'Choose a Folder of PDFs', properties: ['openDirectory'] }
      : { title: 'Choose PDFs', properties: ['openFile', 'multiSelections'], filters: PDF_FILTERS }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return null
    const paths = folder ? await pdfsIn(res.filePaths[0] ?? '', recursive === true) : res.filePaths
    return paths.map((p) => ({ handle: grants.grant(p), where: p }))
  })
  handle('batch:existing', async (_e, folderId, names) => {
    const dir = folders.get(expectString(folderId))
    if (!dir || !Array.isArray(names)) return []
    return existingNames(
      dir,
      (names as unknown[]).filter((n): n is string => typeof n === 'string' && isPlainPdfName(n))
    )
  })
  handle('batch:write', async (_e, folderId, name, bytes, replace) => {
    const dir = folders.get(expectString(folderId))
    if (!dir) return { ok: false, message: 'Choose the output folder again.' }
    const n = expectString(name)
    if (!isPlainPdfName(n)) return { ok: false, message: 'PaperTidy couldn’t name the file.' }
    const target = join(dir, n)
    // Rule 1: an output never replaces a file PaperTidy was given (an input, an open document).
    if (grants.has(target)) return { ok: false, message: 'The output would replace an input file: refused.' }
    if (replace !== true && (await existingNames(dir, [n])).length > 0)
      return { ok: false, message: `${n} already exists in the output folder.` }
    try {
      await writeFileAtomic(target, new Uint8Array(expectArrayBuffer(bytes)), { keepBackup: false })
      return { ok: true, name: n }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
  })
  handle('batch:writeLog', async (_e, folderId, text, which) => {
    const dir = folders.get(expectString(folderId))
    if (!dir) return undefined
    const name = which === 'watch' ? 'papertidy-watch-log.txt' : 'papertidy-batch-log.txt'
    await writeFileAtomic(join(dir, name), new TextEncoder().encode(expectString(text)), {
      keepBackup: false
    })
    return undefined
  })
  let watching: { readonly timer: NodeJS.Timeout; readonly release: () => void } | null = null
  const stopWatch = (): void => {
    if (!watching) return
    clearInterval(watching.timer)
    watching.release()
    watching = null
  }
  handle('watch:start', async (event, folderId, outputFolderId, includeExisting) => {
    const dir = folders.get(expectString(folderId))
    const out = folders.get(expectString(outputFolderId))
    if (!dir || !out) return { ok: false, message: 'Choose the folders again.' }
    if (samePath(dir, out)) return { ok: false, message: 'The output folder can’t be the watched folder.' }
    stopWatch()
    const win = BrowserWindow.fromWebContents(event.sender)
    const watch = new FolderWatch(
      dir,
      (p) => {
        if (win && !win.isDestroyed())
          sendToRenderer(win, 'watch:file', { handle: grants.grant(p), where: p })
      },
      includeExisting === true
    )
    await watch.poll()
    const timer = setInterval(() => {
      watch.poll().catch(() => undefined)
    }, 3000)
    timer.unref()
    // The watch ends with its window; one listener per watch, removed when it stops.
    const onClosed = (): void => {
      stopWatch()
    }
    win?.once('closed', onClosed)
    watching = {
      timer,
      release: () => {
        if (win && !win.isDestroyed()) win.removeListener('closed', onClosed)
      }
    }
    return { ok: true }
  })
  handle('watch:stop', () => {
    stopWatch()
    return undefined
  })
  handle('batch:openFolder', async (_e, folderId) => {
    const dir = folders.get(expectString(folderId))
    if (dir) await shell.openPath(dir)
    return undefined
  })

  handle('files:writeParts', async (event, folderId, files) => {
    const dir = folders.get(expectString(folderId))
    if (!dir) return { ok: false, cancelled: false, message: 'Choose the folder again.' }
    const parts = parseOutputFiles(files)
    if (!parts) return { ok: false, cancelled: false, message: 'PaperTidy couldn’t name the files.' }
    const existing = await existingNames(
      dir,
      parts.map((p) => p.name)
    )
    if (existing.length > 0) {
      const win = BrowserWindow.fromWebContents(event.sender)
      const list =
        existing.slice(0, 5).join('\n') + (existing.length > 5 ? `\n…and ${existing.length - 5} more` : '')
      const opts: MessageBoxOptions = {
        type: 'question',
        buttons: ['Replace', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message:
          existing.length === 1
            ? `Replace “${existing[0] ?? ''}” in ${basename(dir)}?`
            : `Replace ${existing.length} files in ${basename(dir)}?`,
        detail: list
      }
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      if (r.response !== 0) return { ok: false, cancelled: true, message: 'Nothing was written.' }
    }
    try {
      await writeOutputs(dir, parts)
    } catch (err) {
      return { ok: false, cancelled: false, message: err instanceof Error ? err.message : String(err) }
    }
    return { ok: true, written: parts.length }
  })
  handle('actions:list', () => deps.actions.get())
  handle('actions:save', (_e, action) => deps.actions.save(action))
  handle('actions:remove', async (_e, id) => {
    await deps.actions.remove(expectString(id))
    return undefined
  })
  handle('actions:import', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: 'Import an Action',
      properties: ['openFile'],
      filters: [{ name: 'PaperTidy Actions', extensions: ['json'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    const st = await fsp.stat(path)
    if (st.size > 20 * 1024 * 1024) return { error: 'That file is too large to be an Action.' }
    const a = readActionFile(await fsp.readFile(path, 'utf8'))
    if (!a) return { error: 'That file isn’t a PaperTidy Action (or a step in it is out of range).' }
    // A new id: importing never replaces an Action already here.
    return {
      action: await deps.actions.save({ ...a, id: `a${randomUUID().replace(/-/g, '').slice(0, 12)}` })
    }
  })
  handle('actions:export', async (event, id) => {
    const a = deps.actions.get().find((x) => x.id === expectString(id))
    if (!a) return { ok: false, message: 'No such Action.' }
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: SaveDialogOptions = {
      title: 'Export Action',
      defaultPath: `${safeFileName(a.name)}${ACTION_FILE_EXTENSION}`,
      filters: [{ name: 'PaperTidy Actions', extensions: ['json'] }]
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return { ok: false, message: '' }
    await writeFileAtomic(res.filePath, new TextEncoder().encode(actionFileText(a)), { keepBackup: false })
    return { ok: true, message: basename(res.filePath) }
  })
}
