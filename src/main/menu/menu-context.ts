import { type MenuCommand, type MenuState, type RecentFile, type ThemeSetting } from '@shared/ipc'

export interface MenuActions {
  setTheme(theme: ThemeSetting): void
  /** View > UI Size (M19). */
  setUiScale(scale: number): void
  openDialog(): void
  openRecent(path: string): void
  clearRecent(): void
  command(cmd: MenuCommand): void
  /** Undo/redo in the focused text field, if any (no-op otherwise). */
  textEdit(kind: 'undo' | 'redo'): void
  /** Help > Reveal Logs (M19). */
  revealLogs(): void
  /** Help > Check for Updates (D-050): opens the download page in the browser. */
  checkForUpdates(): void
  /** Help > About PaperTidy (M19). */
  about(): void
}

/** What the menus are built from. */
export interface MenuContext {
  readonly recent: readonly RecentFile[]
  readonly menuState: MenuState
  readonly actions: MenuActions
  readonly isDev: boolean
  readonly theme: ThemeSetting
  readonly uiScale: number
  readonly isMac: boolean
}
