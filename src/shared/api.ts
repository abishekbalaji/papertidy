import type { KeyPress } from './shortcuts'
import type { ConvertResult, HtmlPdfOptions } from './convert/convert'
import type { PrintOptions } from './pages/print'
import type { OcrModel } from './text/ocr'
import type {
  ExternalChange,
  FileHandle,
  IpcContract,
  MenuCommand,
  MenuEntry,
  MenuState,
  PickedImage,
  RecentFile,
  RecoveryEntry,
  SavePurpose,
  SaveResult,
  SavedView,
  Settings,
  SettingsPatch,
  StampAddResult,
  StampEntry,
  TextSaveResult,
  UnsavedChoice
} from './ipc'
import type { DigitalId, DigitalIdList, IdentityResult, NewDigitalId } from './signing/digital-signatures'
import type { SystemFontInfo } from './text/fonts'
import type {
  SignatureEntry,
  SignatureKind,
  SignatureLibrary,
  SignaturePayload,
  SignatureSource
} from './signing/signatures'

/** Shape of `window.papertidy`, exposed by the preload script. */
export interface PaperTidyApi {
  readonly platform: string
  /** True only when launched with --papertidy-test-hooks (E2E). */
  readonly testHooks: boolean
  readonly files: {
    /** M21: PDFs, images and Office documents to merge. */
    chooseMergeInputs(title: string): Promise<FileHandle[]>
    /** M21: shows the file in the system's file manager. */
    reveal(fileId: string): Promise<undefined>
    openDialog(): Promise<FileHandle[]>
    /** For drag-drop: grants access to a dropped `File` (PDFs only). */
    grantDropped(file: File, asSource?: boolean): Promise<FileHandle | null>
    /** Split (M5): a folder to write into. */
    chooseFolder(title: string): Promise<{ readonly id: string; readonly name: string } | null>
    /** Split (M5): new PDFs into that folder; asks before replacing files. */
    writeParts(
      folderId: string,
      files: readonly { readonly name: string; readonly bytes: ArrayBuffer }[]
    ): Promise<IpcContract['files:writeParts']['result']>
    /** Pick PDFs to take pages from (insert, merge); they don't become recent files. */
    choosePdfs(title: string, multiple: boolean): Promise<FileHandle[]>
    chooseImages(title: string): Promise<FileHandle[]>
    /** M16: files to attach, with their size and modification time. */
    chooseAttachments(title: string): Promise<IpcContract['files:chooseAttachments']['result']>
    /** M16: a file dropped on the attachments panel. */
    grantDroppedAttachment(file: File): Promise<IpcContract['files:grantDroppedAttachment']['result']>
    /** M16: where to save an attachment; then writeBytesTo. */
    chooseAttachmentPath(name: string): Promise<{ id: string; name: string } | null>
    /** M16: opens an attachment with its default app (never programs or scripts). */
    openAttachment(name: string, bytes: ArrayBuffer): Promise<IpcContract['files:openAttachment']['result']>
    openRecent(path: string): Promise<FileHandle | null>
    read(id: string): Promise<ArrayBuffer>
    save(id: string, bytes: ArrayBuffer, opts?: { backup: boolean }): Promise<SaveResult>
    /** Save As / Save a Copy: pick a target (granted), then save() to it. */
    chooseSavePath(
      currentId: string | null,
      purpose: SavePurpose,
      suggestedName?: string
    ): Promise<FileHandle | null>
    /** `formdata`: JSON, FDF or XFDF (the extension chosen says which). */
    chooseTextPath(
      suggestedName: string,
      kind: 'txt' | 'md' | 'html' | 'docx' | 'xfdf' | 'formdata'
    ): Promise<{ id: string; name: string } | null>
    openFormData(): Promise<IpcContract['files:openFormData']['result']>
    openXfdf(): Promise<{ readonly name: string; readonly text: string } | { readonly error: string } | null>
    writeTextTo(id: string, text: string): Promise<TextSaveResult>
    writeBytesTo(id: string, bytes: ArrayBuffer): Promise<TextSaveResult>
    /** Files that arrived before the renderer was listening (argv, macOS open-file). Call once. */
    takePending(): Promise<FileHandle[]>
    watch(fileIds: string[]): Promise<undefined>
    /** Another program changed or deleted an open file. Returns an unsubscribe function. */
    onChangedOnDisk(listener: (fileId: string, change: ExternalChange) => void): () => void
    /** Files pushed from main (menu, second instance, open-file). Returns an unsubscribe function. */
    onOpenRequested(listener: (files: FileHandle[]) => void): () => void
  }
  /** Menu items handled by the renderer. Returns an unsubscribe function. */
  onMenuCommand(listener: (cmd: MenuCommand) => void): () => void
  readonly clipboard: {
    /** The clipboard's image as PNG bytes, or null (M14). */
    readImage(): Promise<ArrayBuffer | null>
    writeText(text: string): Promise<undefined>
  }
  readonly shell: {
    /** Opens an http(s)/mailto URL outside PaperTidy. Main re-validates it. */
    openExternal(url: string): Promise<boolean>
  }
  readonly recent: {
    list(): Promise<RecentFile[]>
    clear(): Promise<IpcContract['recent:clear']['result']>
    pin(path: string, pinned: boolean): Promise<RecentFile[]>
    remove(path: string): Promise<RecentFile[]>
    thumbnail(path: string): Promise<ArrayBuffer | null>
    setThumbnail(fileId: string, png: ArrayBuffer): Promise<undefined>
    /** Returns an unsubscribe function. */
    onChanged(listener: () => void): () => void
    contextMenu(path: string): Promise<IpcContract['recent:contextMenu']['result']>
  }
  /** M19: the default PDF app. */
  readonly app: {
    makeDefault(): Promise<IpcContract['app:makeDefault']['result']>
  }
  readonly settings: {
    get(): Promise<Settings>
    update(patch: SettingsPatch): Promise<Settings>
    /** Settings changed elsewhere (View > Theme). Returns an unsubscribe function. */
    onChanged(listener: (s: Settings) => void): () => void
  }
  readonly window: {
    setFullScreen(on: boolean): Promise<undefined>
    setDirty(dirty: boolean): Promise<undefined>
    /** The window wants to close with unsaved changes. Returns an unsubscribe function. */
    onCloseRequested(listener: () => void): () => void
    closeResponse(proceed: boolean): Promise<undefined>
  }
  readonly stamps: {
    list(): Promise<StampEntry[]>
    add(): Promise<StampAddResult | null>
    read(id: string): Promise<ArrayBuffer>
    remove(id: string): Promise<undefined>
  }
  readonly content: {
    pickImage(): Promise<PickedImage | null>
  }
  readonly fonts: {
    system(): Promise<SystemFontInfo[]>
    read(path: string): Promise<ArrayBuffer>
  }
  readonly signatures: {
    list(): Promise<SignatureLibrary>
    add(kind: SignatureKind, source: SignatureSource, payload: SignaturePayload): Promise<SignatureEntry>
    read(id: string): Promise<SignaturePayload>
    remove(id: string): Promise<undefined>
    clear(): Promise<undefined>
    pickImage(): Promise<PickedImage | null>
  }
  readonly signing: {
    trustRoots(): Promise<ArrayBuffer[]>
    sign(id: string, prepared: ArrayBuffer, signingTime: string): Promise<ArrayBuffer | null>
  }
  readonly identities: {
    list(): Promise<DigitalIdList>
    create(spec: NewDigitalId): Promise<DigitalId>
    pickFile(): Promise<{ token: string; name: string } | null>
    import(token: string, passphrase: string, remember: boolean): Promise<IdentityResult>
    unlock(id: string, passphrase: string, remember: boolean): Promise<IdentityResult>
    forget(id: string): Promise<undefined>
    remove(id: string): Promise<undefined>
    exportCertificate(id: string): Promise<string | null>
  }
  readonly convert: {
    /** M21: a granted Office file to PDF (Merge). */
    officeFileToPdf(jobId: string, fileId: string): Promise<ConvertResult>
    htmlToPdf(
      jobId: string,
      source: { kind: 'file' } | { kind: 'url'; url: string },
      options: HtmlPdfOptions
    ): Promise<ConvertResult | null>
    officeAvailable(): Promise<boolean>
    officeToPdf(jobId: string): Promise<ConvertResult | null>
    cancel(jobId: string): Promise<undefined>
  }
  /** M18: batch runs (folders come from files.chooseFolder). */
  readonly batch: {
    chooseInputs(
      kind: 'files' | 'folder',
      recursive: boolean
    ): Promise<IpcContract['batch:chooseInputs']['result']>
    existing(folderId: string, names: string[]): Promise<string[]>
    write(
      folderId: string,
      name: string,
      bytes: ArrayBuffer,
      replace: boolean
    ): Promise<IpcContract['batch:write']['result']>
    /** papertidy-batch-log.txt, or papertidy-watch-log.txt for `watch`. */
    writeLog(folderId: string, text: string, which?: 'batch' | 'watch'): Promise<undefined>
    openFolder(folderId: string): Promise<undefined>
  }
  /** M18: the watch folder. */
  readonly watch: {
    start(
      folderId: string,
      outputFolderId: string,
      includeExisting: boolean
    ): Promise<IpcContract['watch:start']['result']>
    stop(): Promise<undefined>
    /** Returns an unsubscribe function. */
    onFile(listener: (file: { readonly handle: FileHandle; readonly where: string }) => void): () => void
  }
  /** M18: saved Actions. */
  readonly actions: {
    list(): Promise<IpcContract['actions:list']['result']>
    save(action: unknown): Promise<IpcContract['actions:save']['result']>
    remove(id: string): Promise<undefined>
    import(): Promise<IpcContract['actions:import']['result']>
    export(id: string): Promise<IpcContract['actions:export']['result']>
  }
  /** M17: printing (pages are made in a job worker, laid out and printed by main). */
  readonly print: {
    printers(): Promise<IpcContract['print:printers']['result']>
    begin(): Promise<string>
    page(
      job: string,
      index: number,
      kind: 'svg' | 'png',
      data: string | ArrayBuffer,
      width: number,
      height: number
    ): Promise<undefined>
    run(job: string, options: PrintOptions, system: boolean): Promise<IpcContract['print:run']['result']>
    cancel(job: string): Promise<undefined>
  }
  readonly ocr: {
    listModels(): Promise<OcrModel[]>
    importModel(): Promise<OcrModel | null>
    removeModel(code: string): Promise<undefined>
  }
  readonly recovery: {
    write(fileId: string, bytes: ArrayBuffer, name?: string): Promise<undefined>
    remove(fileId: string): Promise<undefined>
    pending(): Promise<RecoveryEntry[]>
    restore(id: string): Promise<{
      readonly handle: FileHandle | null
      readonly name: string
      readonly bytes: ArrayBuffer
    } | null>
    discard(id: string): Promise<undefined>
  }
  readonly snapshots: {
    create(bytes: ArrayBuffer): Promise<string>
    read(id: string): Promise<ArrayBuffer>
    delete(id: string): Promise<undefined>
  }
  readonly dialog: {
    confirmUnsaved(names: string[]): Promise<UnsavedChoice>
    confirmExternalChange(name: string): Promise<'reload' | 'keep'>
    confirmBreakSignatures(name: string, action: string, count: number, rewrite: boolean): Promise<boolean>
  }
  readonly menu: {
    snapshot(): Promise<MenuEntry[]>
    run(key: string): Promise<boolean>
    /** M19: the next key press comes to `onPressed` instead of the menu. */
    record(on: boolean): Promise<undefined>
    onPressed(listener: (press: KeyPress) => void): () => void
    setState(state: MenuState): Promise<undefined>
  }
  readonly viewState: {
    get(fileId: string): Promise<SavedView | null>
    set(fileId: string, view: SavedView): Promise<undefined>
  }
}
