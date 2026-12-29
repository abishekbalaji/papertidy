import { ConvertError, htmlToPdf } from '../services/html-to-pdf'
import { convertOffice, findSoffice, OFFICE_EXTENSIONS, OfficeError } from '../services/office'
import {
  BROWSER_IMAGE_TYPES,
  MUPDF_IMAGE_TYPES,
  sanitizeHtmlPdfOptions,
  webAddress
} from '@shared/convert/convert'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { rootCertificates } from 'node:tls'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
  type IpcMainInvokeEvent,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import type {
  PickedImage,
  FileHandle,
  IpcChannel,
  IpcContract,
  IpcEvents,
  MenuState,
  RecoveryEntry,
  SaveResult,
  Settings,
  UnsavedChoice
} from '@shared/ipc'
import { openableExternalUrl } from '@shared/constants'
import { mayOpen } from '@shared/document/structure'
import { attachmentTemp, safeFileName } from '../files/attachment-files'
import { printJobs } from '../services/print'
import type { ActionStore } from '../stores/action-store'
import { ACTION_FILE_EXTENSION, actionFileText, readActionFile } from '@shared/automation/actions'
import { sanitizePrintOptions } from '@shared/pages/print'
import { underTest } from '../app/under-test'
import { writeFileAtomic } from '../files/atomic-write'
import { existingNames, isPlainPdfName, parseOutputFiles, writeOutputs } from '../files/folder-output'
import { pdfsIn } from '../files/batch-files'
import { findMenuItem, snapshotMenu } from '../menu/menu-snapshot'
import { defaultAccelerators } from '../menu/menu'
import { shortcutRecorder } from '../menu/shortcut-recorder'
import { makeDefaultPdfApp } from '../app/default-app'
import { FolderWatch } from '../files/folder-watch'
import { samePath } from '../stores/recent-files'
import type { CloseGuard } from '../app/close-guard'
import type { FileWatcher } from '../files/file-watcher'
import { sanitizeMenuState } from '../menu/menu-state'
import { describeSaveError } from '../files/save-errors'
import { imageType, MAX_STAMP_BYTES } from '../stores/stamp-store'
import { suggestedSavePath } from '../files/save-paths'
import type { FileGrants } from '../files/file-grants'
import type { FileIntake } from '../files/file-intake'
import type { RecentFilesStore } from '../stores/recent-files'
import { APP_ORIGIN } from '../security/security-policy'
import type { SettingsStore } from '../stores/settings-store'
import type { RecoveryStore } from '../stores/recovery-store'
import type { SnapshotStore } from '../stores/snapshots'
import type { StampStore } from '../stores/stamp-store'
import type { SignatureStore } from '../stores/signature-store'
import type { IdentityStore } from '../stores/identity-store'
import type { OcrModelStore } from '../stores/ocr-models'
import type { ThumbnailStore } from '../stores/thumbnails'
import { scanFonts, systemFontDirs } from '../services/font-catalog'
import type { SystemFontInfo } from '@shared/text/fonts'

/** Font collections with CJK can be tens of megabytes; nothing real is bigger. */
const MAX_FONT_BYTES = 96 * 1024 * 1024
import { isSignatureKind, isSignatureSource } from '@shared/signing/signatures'
import { sanitizeSavedView, type ViewStateStore } from '../stores/view-state-store'

export interface IpcDeps {
  readonly actions: ActionStore
  readonly viewState: ViewStateStore
  readonly onSettingsChanged: (s: Settings) => void
  readonly grants: FileGrants
  readonly recent: RecentFilesStore
  readonly settings: SettingsStore
  readonly intake: FileIntake
  readonly devOrigin: string | undefined
  readonly onRecentChanged: () => void
  readonly onMenuState: (state: MenuState) => void
  readonly closeGuard: CloseGuard
  readonly snapshots: SnapshotStore
  readonly recovery: RecoveryStore
  readonly watcher: FileWatcher
  readonly stamps: StampStore
  readonly signatures: SignatureStore
  readonly identities: IdentityStore
  readonly ocrModels: OcrModelStore
  readonly thumbnails: ThumbnailStore
  /** Recovery entries found at startup, before this run wrote any. */
  readonly pendingRecovery: Promise<RecoveryEntry[]>
}

type Handler<C extends IpcChannel> = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => Promise<IpcContract[C]['result']> | IpcContract[C]['result']

class IpcArgError extends Error {}

const PDF_FILTERS = [{ name: 'PDF documents', extensions: ['pdf'] }]

/** PAPERTIDY_SOFFICE (a program to run instead of LibreOffice) counts only under test. */
const OFFICE_ENV: NodeJS.ProcessEnv = underTest ? process.env : { ...process.env, PAPERTIDY_SOFFICE: '' }

export function registerIpcHandlers(deps: IpcDeps): void {
  const { grants, recent, settings } = deps

  function handle<C extends IpcChannel>(channel: C, fn: Handler<C>): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event, deps.devOrigin)) throw new Error(`Untrusted IPC sender for ${channel}`)
      return fn(event, ...args)
    })
  }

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

  /** Conversions running, by the renderer's job id (Cancel aborts them). */
  const conversions = new Map<string, AbortController>()
  const startConversion = (jobId: unknown): AbortController => {
    const id = expectString(jobId).slice(0, 100)
    const c = new AbortController()
    conversions.set(id, c)
    return c
  }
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

  handle('print:printers', (event) => printJobs.printers(event.sender))
  handle('print:begin', () => printJobs.begin())
  handle('print:page', async (_e, job, index, kind, data, width, height) => {
    if (kind !== 'svg' && kind !== 'png') throw new IpcArgError('Expected svg or png')
    if (typeof data !== 'string' && !(data instanceof ArrayBuffer))
      throw new IpcArgError('Expected page data')
    if (typeof index !== 'number' || typeof width !== 'number' || typeof height !== 'number')
      throw new IpcArgError('Expected numbers')
    await printJobs.page(expectString(job), index, kind, data, width, height)
    return undefined
  })
  handle('print:run', (_e, job, options, system) =>
    printJobs.run(expectString(job), sanitizePrintOptions(options), system === true)
  )
  handle('print:cancel', (_e, job) => {
    printJobs.cancel(expectString(job))
    return undefined
  })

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
  handle('dialog:confirmBreakSignatures', async (event, name, action, count, rewrite) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const n =
      typeof count === 'number' && count > 1
        ? `its ${Math.round(count)} digital signatures`
        : 'its digital signature'
    const what = expectString(action).slice(0, 100)
    const opts: MessageBoxOptions = {
      type: 'warning',
      title: 'Signed document',
      message: `“${expectString(name).slice(0, 200)}” is signed. ${what} will invalidate ${n}.`,
      detail:
        rewrite === true
          ? 'This rewrites the whole file, so the signatures will no longer verify in PaperTidy, Acrobat or anywhere else.'
          : 'The signatures will still verify, but PaperTidy, Acrobat and other apps will report that the pages changed after signing.',
      buttons: [`${what} Anyway`, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    }
    const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    return res.response === 0
  })
  handle('stamps:list', () => deps.stamps.list())
  handle('stamps:add', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: 'Add Image Stamp',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    try {
      const st = await fsp.stat(path)
      if (st.size > MAX_STAMP_BYTES)
        return { ok: false, message: 'That image is too large for a stamp (over 20 MB).' }
      const entry = await deps.stamps.add(new Uint8Array(await fsp.readFile(path)), basename(path))
      return { ok: true, entry }
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'The image could not be added.' }
    }
  })
  handle('stamps:read', async (_e, id) => {
    const buf = await deps.stamps.read(expectString(id))
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })
  handle('stamps:remove', async (_e, id) => {
    await deps.stamps.remove(expectString(id))
    return undefined
  })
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
  handle('signatures:list', () => deps.signatures.list())
  handle('signatures:add', (_e, kind, source, payload) => {
    if (!isSignatureKind(kind) || !isSignatureSource(source))
      throw new IpcArgError('Expected a signature kind and source')
    // The store checks the payload field by field.
    return deps.signatures.add(kind, source, payload)
  })
  handle('signatures:read', (_e, id) => deps.signatures.read(expectString(id)))
  handle('signatures:remove', async (_e, id) => {
    await deps.signatures.remove(expectString(id))
    return undefined
  })
  handle('signatures:clear', async () => {
    await deps.signatures.clear()
    return undefined
  })
  /** Asks main for a PNG or JPEG (checked by content) and returns its bytes; null if cancelled. */
  async function pickImage(
    event: Electron.IpcMainInvokeEvent,
    title: string,
    maxBytes: number
  ): Promise<PickedImage | null> {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title,
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    try {
      if ((await fsp.stat(path)).size > maxBytes)
        return {
          ok: false,
          message: `That image is too large (over ${Math.round(maxBytes / 1024 / 1024)} MB).`
        }
      const buf = await fsp.readFile(path)
      if (!imageType(buf)) return { ok: false, message: 'Only PNG and JPEG images can be used.' }
      return {
        ok: true,
        bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
        name: basename(path)
      }
    } catch {
      return { ok: false, message: 'The image could not be read.' }
    }
  }
  // Digital IDs (M9). A picked .p12 waits here (by token) for its passphrase; one at a time.
  const pickedIds = new Map<string, Uint8Array>()
  const MAX_ID_FILE = 1024 * 1024
  const expectPassphrase = (v: unknown): string => {
    if (typeof v !== 'string' || v.length > 1024) throw new IpcArgError('Expected a passphrase')
    return v
  }
  handle('signing:trustRoots', () =>
    rootCertificates.map((pem) => {
      const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64')
      return der.buffer.slice(der.byteOffset, der.byteOffset + der.byteLength)
    })
  )
  handle('signing:sign', async (_e, id, prepared, signingTime) => {
    const bytes = new Uint8Array(expectArrayBuffer(prepared))
    const time = new Date(expectString(signingTime))
    if (Number.isNaN(time.getTime())) throw new IpcArgError('Expected a signing time')
    // Within a day of now: the time goes into the signature.
    if (Math.abs(time.getTime() - Date.now()) > 864e5) throw new IpcArgError('That signing time is not now')
    const signed = await deps.identities.sign(expectString(id), bytes, time)
    return signed ? new Uint8Array(signed).buffer : null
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
  handle('identities:list', () => deps.identities.list())
  handle('identities:create', (_e, spec) => {
    if (spec === null || typeof spec !== 'object') throw new IpcArgError('Expected Digital ID details')
    const r = spec as Record<string, unknown>
    // Checked again by the store (checkNewId); empty is allowed here.
    const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 200) : '')
    return deps.identities.create({
      name: text(r['name']),
      email: text(r['email']),
      organization: text(r['organization']),
      years: typeof r['years'] === 'number' ? r['years'] : 0,
      passphrase: expectPassphrase(r['passphrase']),
      remember: r['remember'] === true
    })
  })
  handle('identities:pickFile', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts: OpenDialogOptions = {
      title: 'Import a Digital ID',
      properties: ['openFile'],
      filters: [{ name: 'Digital IDs (PKCS#12)', extensions: ['p12', 'pfx'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const path = res.filePaths[0]
    if (res.canceled || !path) return null
    const st = await fsp.stat(path)
    if (st.size > MAX_ID_FILE) throw new Error('That file is too large to be a Digital ID.')
    pickedIds.clear()
    const token = randomUUID()
    pickedIds.set(token, new Uint8Array(await fsp.readFile(path)))
    return { token, name: basename(path) }
  })
  handle('identities:import', async (_e, token, passphrase, remember) => {
    const key = expectString(token)
    const bytes = pickedIds.get(key)
    if (!bytes) throw new IpcArgError('Choose the file again')
    const r = await deps.identities.import(bytes, expectPassphrase(passphrase), remember === true)
    if (r.ok) pickedIds.delete(key)
    return r
  })
  handle('identities:unlock', (_e, id, passphrase, remember) =>
    deps.identities.unlock(expectString(id), expectPassphrase(passphrase), remember === true)
  )
  handle('identities:forget', async (_e, id) => {
    await deps.identities.forget(expectString(id))
    return undefined
  })
  handle('identities:remove', async (_e, id) => {
    await deps.identities.remove(expectString(id))
    return undefined
  })
  handle('identities:exportCertificate', async (event, id) => {
    const cert = await deps.identities.certificate(expectString(id))
    if (!cert) throw new Error('That Digital ID is gone.')
    const win = BrowserWindow.fromWebContents(event.sender)
    const safe = cert.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Certificate'
    const opts: SaveDialogOptions = {
      title: 'Export Certificate',
      defaultPath: `${safe}.cer`,
      filters: [{ name: 'Certificate (DER)', extensions: ['cer'] }]
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    const path = extname(res.filePath) ? res.filePath : `${res.filePath}.cer`
    await writeFileAtomic(path, Buffer.from(cert.der), { keepBackup: false })
    return basename(path)
  })

  handle('signatures:pickImage', (event) =>
    pickImage(event, 'Choose a Picture of Your Signature', MAX_STAMP_BYTES)
  )
  handle('content:pickImage', (event) => pickImage(event, 'Choose an Image', 50 * 1024 * 1024))
  handle('recovery:write', async (_e, id, bytes, name) => {
    const fileId = expectString(id)
    if (fileId.startsWith('new:')) {
      const label = typeof name === 'string' ? name : 'Untitled.pdf'
      await deps.recovery.writeUntitled(fileId.slice(4), label, new Uint8Array(expectArrayBuffer(bytes)))
      return undefined
    }
    const h = grants.get(fileId)
    if (!h) throw new IpcArgError('File was not opened through PaperTidy')
    await deps.recovery.write(h.path, new Uint8Array(expectArrayBuffer(bytes)))
    return undefined
  })
  handle('recovery:remove', async (_e, id) => {
    const fileId = expectString(id)
    if (fileId.startsWith('new:')) {
      await deps.recovery.removeUntitled(fileId.slice(4))
      return undefined
    }
    const h = grants.get(fileId)
    if (h) await deps.recovery.remove(h.path)
    return undefined
  })
  handle('recovery:pending', async () => {
    // Only those still on disk (one may have been restored or discarded since).
    const now = new Set((await deps.recovery.list()).map((e) => e.id))
    return (await deps.pendingRecovery).filter((e) => now.has(e.id))
  })
  handle('recovery:restore', async (_e, id) => {
    const entryId = expectString(id)
    if (!(await deps.pendingRecovery).some((e) => e.id === entryId)) return null
    const r = await deps.recovery.take(entryId)
    if (!r) return null
    return {
      handle: r.path === '' ? null : grants.grant(r.path),
      name: r.name,
      bytes: r.bytes.buffer.slice(r.bytes.byteOffset, r.bytes.byteOffset + r.bytes.byteLength)
    }
  })
  handle('recovery:discard', async (_e, id) => {
    const entryId = expectString(id)
    if ((await deps.pendingRecovery).some((e) => e.id === entryId)) await deps.recovery.discard(entryId)
    return undefined
  })
  handle('snapshot:create', (_e, bytes) => deps.snapshots.create(new Uint8Array(expectArrayBuffer(bytes))))
  handle('snapshot:read', async (_e, id) => {
    const buf = await deps.snapshots.read(expectString(id))
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })
  handle('snapshot:delete', async (_e, id) => {
    await deps.snapshots.remove(expectString(id))
    return undefined
  })
  handle('window:setDirty', (event, dirty) => {
    deps.closeGuard.setDirty(event.sender, dirty === true)
    return undefined
  })
  handle('window:closeResponse', (event, proceed) => {
    deps.closeGuard.respond(event.sender, proceed === true)
    return undefined
  })
  handle('dialog:confirmUnsaved', async (event, names) => {
    const list = (Array.isArray(names) ? names : [])
      .filter((n): n is string => typeof n === 'string')
      .map((n) => n.slice(0, 200))
    if (list.length === 0) throw new IpcArgError('Expected document names')
    const win = BrowserWindow.fromWebContents(event.sender)
    const opts = unsavedMessage(list)
    const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
    const choices: readonly UnsavedChoice[] = ['save', 'discard', 'cancel']
    return choices[res.response] ?? 'cancel'
  })
  handle('window:setFullScreen', (event, on) => {
    BrowserWindow.fromWebContents(event.sender)?.setFullScreen(on === true)
    return undefined
  })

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

  handle('shell:openExternal', async (_e, url) => {
    // Re-checked here: the renderer is untrusted (rule 8).
    const safe = openableExternalUrl(expectString(url))
    if (!safe) return false
    await shell.openExternal(safe)
    return true
  })

  handle('menu:snapshot', () => {
    const menu = Menu.getApplicationMenu()
    return menu ? snapshotMenu(menu, defaultAccelerators()) : []
  })
  handle('menu:run', (event, key) => {
    const menu = Menu.getApplicationMenu()
    const item = menu ? findMenuItem(menu, expectString(key)) : null
    if (!item?.enabled) return false
    const win = BrowserWindow.fromWebContents(event.sender)
    // As a click would: role items act on the focused window. (The item came
    // from the application menu, so it is Electron's MenuItem, whose `click`
    // Electron types only as Function.)
    const click = (item as Electron.MenuItem).click as (
      event: undefined,
      win: BrowserWindow | undefined,
      contents: Electron.WebContents | undefined
    ) => void
    click.call(item, undefined, win ?? undefined, win?.webContents)
    return true
  })
  handle('app:makeDefault', () =>
    makeDefaultPdfApp({
      platform: process.platform,
      isPackaged: app.isPackaged,
      openExternal: (url) => shell.openExternal(url),
      run: (file, args) =>
        new Promise<void>((done, fail) => {
          execFile(file, [...args], { timeout: 10_000 }, (err) => {
            if (err) fail(new Error(err.message))
            else done()
          })
        })
    })
  )
  handle('shortcuts:record', (event, on) => {
    if (on === true) shortcutRecorder.start(event.sender)
    else shortcutRecorder.stop()
    return undefined
  })
  handle('menu:setState', (_e, state) => {
    const s = sanitizeMenuState(state)
    if (!s) throw new IpcArgError('Expected a menu state')
    deps.onMenuState(s)
    return undefined
  })

  handle('recent:list', () => recent.get())
  handle('recent:clear', async () => {
    await recent.clear()
    await deps.thumbnails.prune(recent.get().map((r) => r.path))
    deps.onRecentChanged()
    return undefined
  })
  const inRecent = (path: unknown): string | null => {
    const p = typeof path === 'string' ? path : ''
    return recent.has(p) ? p : null
  }
  handle('recent:pin', async (_e, path, pinned) => {
    const p = inRecent(path)
    if (!p) return recent.get()
    const list = await recent.pin(p, pinned === true)
    deps.onRecentChanged()
    return list
  })
  handle('recent:remove', async (_e, path) => {
    const p = inRecent(path)
    if (!p) return recent.get()
    const list = await recent.remove(p)
    await deps.thumbnails.prune(list.map((r) => r.path))
    deps.onRecentChanged()
    return list
  })
  handle('recent:thumbnail', async (_e, path) => {
    const p = inRecent(path)
    const png = p ? await deps.thumbnails.read(p) : null
    return png ? (png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer) : null
  })
  handle('recent:setThumbnail', async (_e, fileId, png) => {
    const h = grants.get(expectString(fileId))
    if (h && recent.has(h.path)) await deps.thumbnails.save(h.path, new Uint8Array(expectArrayBuffer(png)))
    return undefined
  })
  handle('recent:contextMenu', (event, path) => {
    const p = inRecent(path)
    if (!p) return null
    const pinned = recent.get().find((r) => samePath(r.path, p))?.pinned === true
    type Choice = 'open' | 'pin' | 'unpin' | 'reveal' | 'remove'
    return new Promise<Choice | null>((done) => {
      const pick = (c: Choice) => () => {
        done(c)
      }
      const win = BrowserWindow.fromWebContents(event.sender)
      Menu.buildFromTemplate([
        { label: 'Open', click: pick('open') },
        { label: pinned ? 'Unpin' : 'Pin to the Top', click: pick(pinned ? 'unpin' : 'pin') },
        { label: process.platform === 'darwin' ? 'Show in Finder' : 'Show in Folder', click: pick('reveal') },
        { type: 'separator' },
        { label: 'Remove from Recent', click: pick('remove') }
      ]).popup({
        ...(win ? { window: win } : {}),
        // A click, if any, comes first; closing without one is no choice.
        callback: () => {
          setTimeout(() => {
            done(null)
          }, 100)
        }
      })
    }).then((c) => {
      if (c === 'reveal') shell.showItemInFolder(p)
      return c
    })
  })

  handle('settings:get', () => settings.get())
  handle('settings:update', async (_e, patch) => {
    if (patch === null || typeof patch !== 'object') throw new IpcArgError('Expected a settings object')
    const next = await settings.update(patch)
    deps.onSettingsChanged(next)
    return next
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

/** Save / Don't Save / Cancel, in that order (the handler maps the response index). */
function unsavedMessage(names: readonly string[]): MessageBoxOptions {
  const one = names.length === 1
  const shown = names.slice(0, 10)
  const lines = names.length > shown.length ? [...shown, `…and ${names.length - shown.length} more`] : shown
  const warning = 'Your changes will be lost if you don’t save them.'
  return {
    type: 'warning',
    title: 'Unsaved changes',
    message: one
      ? `Do you want to save the changes to “${names[0] ?? ''}”?`
      : `Do you want to save the changes to ${names.length} documents?`,
    detail: one ? warning : [...lines, '', warning].join('\n'),
    buttons: [one ? 'Save' : 'Save All', 'Don’t Save', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  }
}

export function sendToRenderer<E extends keyof IpcEvents>(
  win: BrowserWindow,
  channel: E,
  payload: IpcEvents[E]
): void {
  win.webContents.send(channel, payload)
}

function isTrustedSender(event: IpcMainInvokeEvent, devOrigin: string | undefined): boolean {
  const url = event.senderFrame?.url ?? ''
  return url.startsWith(APP_ORIGIN + '/') || (devOrigin !== undefined && url.startsWith(devOrigin + '/'))
}

function expectString(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 32_768) throw new IpcArgError('Expected a string')
  return v
}

function expectArrayBuffer(v: unknown): ArrayBuffer {
  if (!(v instanceof ArrayBuffer)) throw new IpcArgError('Expected an ArrayBuffer')
  return v
}

async function isFile(p: string): Promise<boolean> {
  return fsp.stat(p).then(
    (s) => s.isFile(),
    () => false
  )
}
