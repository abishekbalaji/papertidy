import type { FileHandle, IpcContract, RecentFile, SaveResult, Settings, SettingsPatch } from './ipc'

/** Shape of `window.folio`, exposed by the preload script. */
export interface FolioApi {
  readonly platform: string
  /** True only when launched with --folio-test-hooks (E2E). */
  readonly testHooks: boolean
  readonly files: {
    openDialog(): Promise<FileHandle[]>
    /** For drag-drop: grants access to a dropped `File` (PDFs only). */
    grantDropped(file: File): Promise<FileHandle | null>
    openRecent(path: string): Promise<FileHandle | null>
    read(id: string): Promise<ArrayBuffer>
    save(id: string, bytes: ArrayBuffer): Promise<SaveResult>
    saveAsDialog(bytes: ArrayBuffer, suggestedName: string): Promise<SaveResult | null>
    /** Files pushed from main (argv, second instance, macOS open-file). Returns an unsubscribe function. */
    onOpenRequested(listener: (files: FileHandle[]) => void): () => void
  }
  readonly recent: {
    list(): Promise<RecentFile[]>
    clear(): Promise<IpcContract['recent:clear']['result']>
  }
  readonly settings: {
    get(): Promise<Settings>
    update(patch: SettingsPatch): Promise<Settings>
  }
}
