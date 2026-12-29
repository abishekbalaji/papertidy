import { app, BrowserWindow, type WebContents } from 'electron'

interface GuardState {
  /** Some document in this window has unsaved changes (as the renderer last reported). */
  dirty: boolean
  /** The user has decided (saved or discarded): let the next close through. */
  allowClose: boolean
  /** A closeRequested is out and not answered yet. */
  asking: boolean
}

/**
 * Keeps a window with unsaved documents open until its renderer has asked
 * Save / Don't Save / Cancel (M3). Quitting goes through the same path:
 * Electron closes each window first, and a cancelled close cancels the quit.
 */
export class CloseGuard {
  private readonly states = new Map<number, GuardState>()
  private quitting = false

  constructor() {
    app.on('before-quit', () => {
      this.quitting = true
    })
  }

  attach(win: BrowserWindow): void {
    const id = win.webContents.id
    const st: GuardState = { dirty: false, allowClose: false, asking: false }
    this.states.set(id, st)
    win.on('close', (e) => {
      if (st.allowClose || !st.dirty || win.webContents.isCrashed()) return
      e.preventDefault()
      if (st.asking) return
      st.asking = true
      win.webContents.send('window:closeRequested', null)
    })
    // The edits died with the renderer; nothing left to ask about.
    win.webContents.on('render-process-gone', () => {
      st.dirty = false
    })
    // A hung renderer can't answer; don't trap the user in the window.
    win.on('unresponsive', () => {
      if (!st.asking) return
      st.allowClose = true
      win.close()
    })
    win.on('closed', () => {
      this.states.delete(id)
    })
  }

  setDirty(sender: WebContents, dirty: boolean): void {
    const st = this.states.get(sender.id)
    if (!st) return
    st.dirty = dirty
    const win = BrowserWindow.fromWebContents(sender)
    if (win && process.platform === 'darwin') win.setDocumentEdited(dirty)
  }

  respond(sender: WebContents, proceed: boolean): void {
    const st = this.states.get(sender.id)
    const win = BrowserWindow.fromWebContents(sender)
    if (!st || !win) return
    st.asking = false
    if (!proceed) {
      this.quitting = false
      return
    }
    st.allowClose = true
    win.close()
    // macOS keeps running without windows; finish the quit the user asked for.
    if (this.quitting) app.quit()
  }
}
