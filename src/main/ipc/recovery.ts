import { type Ipc, IpcArgError, expectString, expectArrayBuffer } from './context'

/** Crash recovery copies and undo snapshots. */
export function registerRecovery({ deps, handle }: Ipc): void {
  const { grants } = deps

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
}
