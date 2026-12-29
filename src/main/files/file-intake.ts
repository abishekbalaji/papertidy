import { promises as fsp } from 'node:fs'
import type { BrowserWindow } from 'electron'
import type { FileHandle } from '@shared/ipc'
import type { FileGrants } from './file-grants'
import type { RecentFilesStore } from '../stores/recent-files'
import type { SettingsStore } from '../stores/settings-store'

/**
 * Files that arrive from outside the renderer: the command line, a second
 * instance, macOS "Open with" (open-file), the File menu. Until the renderer
 * has asked for them (files:takePending), they're queued.
 */
export class FileIntake {
  private pending: FileHandle[] = []
  private rendererReady = false
  private win: BrowserWindow | null = null

  constructor(
    private readonly grants: FileGrants,
    private readonly recent: RecentFilesStore,
    private readonly settings: SettingsStore,
    private readonly onRecentChanged: () => void
  ) {}

  attach(win: BrowserWindow): void {
    this.win = win
    this.rendererReady = false
    win.webContents.on('did-start-loading', () => {
      this.rendererReady = false
    })
  }

  /** Grants and delivers existing PDF files; silently skips paths that aren't files. */
  async deliver(paths: readonly string[]): Promise<FileHandle[]> {
    const handles: FileHandle[] = []
    for (const p of paths) {
      const isFile = await fsp.stat(p).then(
        (s) => s.isFile(),
        () => false
      )
      if (!isFile) continue
      const h = this.grants.grant(p)
      await this.recent.add(h.path, this.settings.get().recentFilesLimit)
      handles.push(h)
    }
    if (handles.length > 0) this.onRecentChanged()
    if (handles.length === 0) return handles
    if (this.rendererReady && this.win && !this.win.isDestroyed()) {
      this.win.webContents.send('files:openRequested', handles)
    } else {
      this.pending.push(...handles)
    }
    this.focus()
    return handles
  }

  /** Called by the renderer once it can receive files; returns anything queued. */
  takePending(): FileHandle[] {
    this.rendererReady = true
    const out = this.pending
    this.pending = []
    return out
  }

  focus(): void {
    const w = this.win
    if (!w || w.isDestroyed()) return
    if (w.isMinimized()) w.restore()
    w.focus()
  }
}
