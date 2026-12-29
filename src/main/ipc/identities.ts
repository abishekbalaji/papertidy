import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { basename, extname } from 'node:path'
import { rootCertificates } from 'node:tls'
import {
  BrowserWindow,
  dialog,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { writeFileAtomic } from '../files/atomic-write'
import { type Ipc, IpcArgError, expectString, expectArrayBuffer } from './context'

/** Digital IDs and signing with them. */
export function registerIdentities({ deps, handle }: Ipc): void {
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
}
