import { promises as fsp } from 'node:fs'
import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import type { IpcChannel, IpcContract, IpcEvents, MenuState, RecoveryEntry, Settings } from '@shared/ipc'
import type { ActionStore } from '../stores/action-store'
import type { CloseGuard } from '../app/close-guard'
import type { FileWatcher } from '../files/file-watcher'
import type { FileGrants } from '../files/file-grants'
import type { FileIntake } from '../files/file-intake'
import type { RecentFilesStore } from '../stores/recent-files'
import type { SettingsStore } from '../stores/settings-store'
import type { RecoveryStore } from '../stores/recovery-store'
import type { SnapshotStore } from '../stores/snapshots'
import type { StampStore } from '../stores/stamp-store'
import type { SignatureStore } from '../stores/signature-store'
import type { IdentityStore } from '../stores/identity-store'
import type { OcrModelStore } from '../stores/ocr-models'
import type { ThumbnailStore } from '../stores/thumbnails'
import { type ViewStateStore } from '../stores/view-state-store'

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

export type Handler<C extends IpcChannel> = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => Promise<IpcContract[C]['result']> | IpcContract[C]['result']

export class IpcArgError extends Error {}

export const PDF_FILTERS = [{ name: 'PDF documents', extensions: ['pdf'] }]

export function expectString(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > 32_768) throw new IpcArgError('Expected a string')
  return v
}

export function expectArrayBuffer(v: unknown): ArrayBuffer {
  if (!(v instanceof ArrayBuffer)) throw new IpcArgError('Expected an ArrayBuffer')
  return v
}

export async function isFile(p: string): Promise<boolean> {
  return fsp.stat(p).then(
    (s) => s.isFile(),
    () => false
  )
}

export function sendToRenderer<E extends keyof IpcEvents>(
  win: BrowserWindow,
  channel: E,
  payload: IpcEvents[E]
): void {
  win.webContents.send(channel, payload)
}

/** What each area's handlers get. */
export interface Ipc {
  readonly deps: IpcDeps
  /** Registers a handler that refuses any sender but PaperTidy's own page. */
  readonly handle: <C extends IpcChannel>(channel: C, fn: Handler<C>) => void
}
