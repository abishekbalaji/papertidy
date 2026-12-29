import { BrowserWindow, Menu, shell } from 'electron'
import { samePath } from '../stores/recent-files'
import { type Ipc, IpcArgError, expectString, expectArrayBuffer } from './context'

/** Recent files and settings. */
export function registerRecent({ deps, handle }: Ipc): void {
  const { grants, recent, settings } = deps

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
}
