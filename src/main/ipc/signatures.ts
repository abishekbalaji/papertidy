import { promises as fsp } from 'node:fs'
import { basename } from 'node:path'
import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron'
import type { PickedImage } from '@shared/ipc'
import { imageType, MAX_STAMP_BYTES } from '../stores/stamp-store'
import { isSignatureKind, isSignatureSource } from '@shared/signing/signatures'
import { type Ipc, IpcArgError, expectString } from './context'

/** Saved signatures, stamps and pictures. */
export function registerSignatures({ deps, handle }: Ipc): void {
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

  handle('signatures:pickImage', (event) =>
    pickImage(event, 'Choose a Picture of Your Signature', MAX_STAMP_BYTES)
  )
  handle('content:pickImage', (event) => pickImage(event, 'Choose an Image', 50 * 1024 * 1024))
}
