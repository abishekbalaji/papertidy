import { execFile } from 'node:child_process'
import { app, BrowserWindow, dialog, Menu, shell, type MessageBoxOptions } from 'electron'
import type { UnsavedChoice } from '@shared/ipc'
import { openableExternalUrl } from '@shared/constants'
import { findMenuItem, snapshotMenu } from '../menu/menu-snapshot'
import { defaultAccelerators } from '../menu/menu'
import { shortcutRecorder } from '../menu/shortcut-recorder'
import { makeDefaultPdfApp } from '../app/default-app'
import { sanitizeMenuState } from '../menu/menu-state'
import { type Ipc, IpcArgError, expectString } from './context'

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

/** The window, the menu and the system around them. */
export function registerWindow({ deps, handle }: Ipc): void {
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
}
