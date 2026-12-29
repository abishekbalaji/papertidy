import type { KeyPress } from './shortcuts'
/**
 * IPC contract between renderer (via preload) and main. Every channel is
 * listed here with its argument and result types; main validates arguments
 * at runtime because the renderer is untrusted.
 */

import type { Action } from './automation/actions'
import type { ConvertResult, HtmlPdfOptions } from './convert/convert'
import type { OcrModel } from './text/ocr'
import type { OptimizeSettings } from './convert/optimize'
import type { DigitalId, DigitalIdList, IdentityResult, NewDigitalId } from './signing/digital-signatures'
import type { SystemFontInfo } from './text/fonts'
import type { PatternPreset } from './redaction/redact-patterns'
import type {
  SignatureEntry,
  SignatureKind,
  SignatureLibrary,
  SignaturePayload,
  SignatureSource
} from './signing/signatures'

/**
 * A file the main process has granted the renderer access to. The renderer
 * never names arbitrary paths: it gets handles from dialogs, drag-drop, the
 * command line or the recent list, and refers to them by `id`.
 */
export interface FileHandle {
  readonly id: string
  readonly path: string
  readonly name: string
}

export interface RecentFile {
  readonly path: string
  readonly name: string
  readonly openedAt: number
  /** M19: kept at the top of the welcome screen and never trimmed. */
  readonly pinned?: boolean
}

export type ThemeSetting = 'system' | 'light' | 'dark'

/** M19: the sizes the app's controls can be (pages keep their own zoom). */
export const UI_SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5] as const

export interface Settings {
  /** Rule 1: copy the previous version to `<file>.bak` on save. */
  readonly keepBackupOnSave: boolean
  /** Memory budget for the page render cache (M1). */
  readonly renderCacheMB: number
  readonly theme: ThemeSetting
  readonly recentFilesLimit: number
  /** Crash recovery: how often unsaved documents are written aside, in seconds (5–600). */
  readonly recoveryIntervalSec: number
  /** Author written into new annotations (M4); the OS user name until changed. */
  readonly annotationAuthor: string
  /** The Comment toolbar's choices per tool (colour, width, fill, text font and size), kept between runs. */
  readonly annotationTools: AnnotationToolDefaults
  /** M7: seal the signature library with the OS keychain (when the OS can). */
  readonly encryptSignatures: boolean
  /** M7: placed signatures become part of the page when the document is saved. */
  readonly flattenSignaturesOnSave: boolean
  /** M10: Search & Redact's patterns (editable; DEFAULT_PRESETS to start). */
  readonly redactionPresets: readonly PatternPreset[]
  /** M11: the languages Recognize Text starts with (Tesseract codes). */
  readonly ocrLanguages: readonly string[]
  /** M12: what Optimize… starts with (the last preset, custom settings, grayscale). */
  readonly optimize: OptimizeSettings
  /**
   * M19: shortcut changes. A menu item id, or "tool:<id>" for a comment
   * tool's key, maps to its accelerator or key ('' for none).
   */
  readonly shortcuts: Readonly<Record<string, string>>
  /** M19: the size of the app's controls and text (one of UI_SCALES); pages keep their zoom. */
  readonly uiScale: number
}

export interface AnnotationToolDefaults {
  readonly colors: Readonly<Record<string, readonly number[]>>
  readonly widths: Readonly<Record<string, number>>
  readonly fills: Readonly<Record<string, readonly number[]>>
  readonly textFont: string
  readonly textSize: number
}

export type SettingsPatch = Partial<Settings>

/** Where the reader left a file (M1: remember last page and zoom). */
export interface SavedView {
  readonly page: number
  readonly zoom: number
  readonly zoomMode: 'custom' | 'fit-width' | 'fit-page'
  readonly mode: 'single' | 'continuous' | 'spread'
  readonly coverPage: boolean
  readonly savedAt: number
}

/** One runnable item of the application menu, for the command palette (M19). */
export interface MenuEntry {
  /** `id:<menu item id>`, or `at:<positions>` for a role item without an id. */
  readonly key: string
  readonly label: string
  /** The menus it sits in, e.g. ["Document", "Pages"]. */
  readonly path: readonly string[]
  /** Electron accelerator syntax, e.g. "CmdOrCtrl+Shift+S". */
  readonly accelerator: string | null
  /** Its shortcut before the owner changed it. */
  readonly defaultAccelerator: string | null
  readonly enabled: boolean
  /** For checkbox and radio items. */
  readonly checked: boolean | null
}

/** What the native menu needs to know about the active document (M3). */
export interface MenuState {
  /** "Rotate Page" for "Undo Rotate Page"; null when there is nothing to undo. */
  readonly undoLabel: string | null
  readonly redoLabel: string | null
  /** A document is open and ready (Save As, Save a Copy). */
  readonly hasDocument: boolean
  /** The active document has unsaved changes (Save). */
  readonly dirty: boolean
}

export const EMPTY_MENU_STATE: MenuState = {
  undoLabel: null,
  redoLabel: null,
  hasDocument: false,
  dirty: false
}

export type SavePurpose = 'saveAs' | 'saveCopy' | 'saveRedacted' | 'saveOptimized'

/** Unsaved changes from a run that didn't quit cleanly (crash recovery, M3). */
export interface RecoveryEntry {
  readonly id: string
  /** '' for a document that had no file yet. */
  readonly path: string
  readonly name: string
  readonly untitled: boolean
  readonly savedAt: number
  readonly size: number
}

/** A custom image stamp in PaperTidy's library (M4). */
export interface StampEntry {
  readonly id: string
  readonly name: string
  readonly type: 'png' | 'jpeg'
}

export type PickedImage =
  | { readonly ok: true; readonly bytes: ArrayBuffer; readonly name: string }
  | { readonly ok: false; readonly message: string }

export type StampAddResult =
  { readonly ok: true; readonly entry: StampEntry } | { readonly ok: false; readonly message: string }

/** What another program did to an open file. */
export type ExternalChange = 'modified' | 'deleted'

/** The answer to "Save changes before closing?". */
export type UnsavedChoice = 'save' | 'discard' | 'cancel'

export type SaveResult =
  | { readonly ok: true; readonly handle: FileHandle; readonly backupPath: string | null }
  | { readonly ok: false; readonly code: SaveErrorCode; readonly message: string }

export type TextSaveResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly code: SaveErrorCode; readonly message: string }

export type SaveErrorCode = 'NOT_GRANTED' | 'LOCKED' | 'NO_PERMISSION' | 'NO_SPACE' | 'IO_ERROR'

export interface IpcContract {
  'files:openDialog': { args: []; result: FileHandle[] }
  /** Called once the renderer can receive files; returns those that arrived before (argv, open-file). */
  'files:takePending': { args: []; result: FileHandle[] }
  /** `asSource`: pages are taken from it (M5 insert, merge); it isn't opened, so it isn't a recent file. */
  'files:grantDropped': { args: [path: string, asSource?: boolean]; result: FileHandle | null }
  /** M5 (split): pick a folder to write into; an id for it, or null. */
  'files:chooseFolder': {
    args: [title: string]
    result: { readonly id: string; readonly name: string } | null
  }
  /**
   * M5 (split): write new PDFs into a chosen folder. Asks once before
   * replacing files that exist (`cancelled` if the user said no).
   */
  'files:writeParts': {
    args: [folderId: string, files: readonly { readonly name: string; readonly bytes: ArrayBuffer }[]]
    result:
      | { readonly ok: true; readonly written: number }
      | { readonly ok: false; readonly cancelled: boolean; readonly message: string }
  }
  /** M14: pick images for a new PDF (PNG, JPEG, JPEG 2000, TIFF, BMP, GIF, WebP). Not added to recent files. */
  'files:chooseImages': { args: [title: string]; result: FileHandle[] }
  /** M21: files to merge: PDFs, images and Office documents (granted; not recent files). */
  'files:chooseMergeInputs': { args: [title: string]; result: FileHandle[] }
  /** M18: the saved Actions. */
  'actions:list': { args: []; result: Action[] }
  /** M18: saves (adds or replaces by id); returns it as saved (a taken name gets a number). */
  'actions:save': { args: [action: unknown]; result: Action }
  'actions:remove': { args: [id: string]; result: undefined }
  /** M18: from a .papertidy-action.json the user picks; saved under a new id. */
  'actions:import': { args: []; result: { readonly action: Action } | { readonly error: string } | null }
  /** M18: to a file the user picks (message: its name, or why not; '' if cancelled). */
  'actions:export': { args: [id: string]; result: { readonly ok: boolean; readonly message: string } }
  /**
   * M18 batch: input files (granted), chosen as files or as a folder's PDFs
   * (with its subfolders when `recursive`). `where` is the path, for the log.
   */
  'batch:chooseInputs': {
    args: [kind: 'files' | 'folder', recursive: boolean]
    result: { readonly handle: FileHandle; readonly where: string }[] | null
  }
  /** M18: which of these names already exist in a chosen folder. */
  'batch:existing': { args: [folderId: string, names: string[]]; result: string[] }
  /**
   * M18: writes one output into a chosen folder (atomically). Refused when it
   * would replace a file PaperTidy was given (an input), or exists and `replace` is off.
   */
  'batch:write': {
    args: [folderId: string, name: string, bytes: ArrayBuffer, replace: boolean]
    result: { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string }
  }
  /** M18: papertidy-batch-log.txt in a chosen folder. */
  'batch:writeLog': { args: [folderId: string, text: string, which?: 'batch' | 'watch']; result: undefined }
  /** M18: shows a chosen folder in the system's file manager. */
  'batch:openFolder': { args: [folderId: string]; result: undefined }
  /**
   * M18: watches a chosen folder (every 3 s, while PaperTidy is open; one watch
   * at a time). Each PDF that has stopped changing arrives as watch:file.
   * Refused when the output folder is the watched folder.
   */
  'watch:start': {
    args: [folderId: string, outputFolderId: string, includeExisting: boolean]
    result: { readonly ok: true } | { readonly ok: false; readonly message: string }
  }
  'watch:stop': { args: []; result: undefined }
  /** M17: the printers, the system default marked. */
  'print:printers': {
    args: []
    result: { readonly name: string; readonly displayName: string; readonly isDefault: boolean }[]
  }
  /** M17: starts a print job (a private folder for its pages); its id. */
  'print:begin': { args: []; result: string }
  /** M17: one page of the job: SVG text or PNG bytes, and its size in points. */
  'print:page': {
    args: [
      job: string,
      index: number,
      kind: 'svg' | 'png',
      data: string | ArrayBuffer,
      width: number,
      height: number
    ]
    result: undefined
  }
  /** M17: lays the sheets out and prints them (`system`: with the system's print dialog). */
  'print:run': {
    args: [job: string, options: unknown, system: boolean]
    result:
      { readonly ok: true } | { readonly ok: false; readonly cancelled: boolean; readonly message: string }
  }
  /** M17: stops a job before it reaches the printer. */
  'print:cancel': { args: [job: string]; result: undefined }
  /** M16: any files to attach (granted), with their size and modification time (ms). */
  'files:chooseAttachments': {
    args: [title: string]
    result: { readonly handle: FileHandle; readonly size: number; readonly modified: number }[]
  }
  /** M16: a file dropped on the attachments panel (any type), with its size and modification time. */
  'files:grantDroppedAttachment': {
    args: [path: string]
    result: { readonly handle: FileHandle; readonly size: number; readonly modified: number } | null
  }
  /** M16: where to save an attachment (then files:writeBytesTo). */
  'files:chooseAttachmentPath': { args: [name: string]; result: { id: string; name: string } | null }
  /**
   * M16: opens an attachment with the system's default app, from a private
   * temporary copy. Only types on shared/structure SAFE_TO_OPEN open.
   */
  'files:openAttachment': {
    args: [name: string, bytes: ArrayBuffer]
    result: { readonly ok: true } | { readonly ok: false; readonly message: string }
  }
  /** M14: the clipboard's image as PNG bytes, or null when it holds none. */
  'clipboard:readImage': { args: []; result: ArrayBuffer | null }
  /**
   * M14: an HTML file (main asks which) or a web page (an address the user
   * typed) to PDF. Null when no file was chosen. `jobId` lets convert:cancel stop it.
   */
  'convert:htmlToPdf': {
    args: [jobId: string, source: { kind: 'file' } | { kind: 'url'; url: string }, options: HtmlPdfOptions]
    result: ConvertResult | null
  }
  /** M14: whether LibreOffice (soffice) is installed. */
  'convert:officeAvailable': { args: []; result: boolean }
  /** M14: an Office file (main asks which) to PDF through LibreOffice. Null when no file was chosen. */
  'convert:officeToPdf': { args: [jobId: string]; result: ConvertResult | null }
  'convert:cancel': { args: [jobId: string]; result: undefined }
  /** M21: a granted Office file (chosen for Merge) to PDF through LibreOffice. */
  'convert:officeFileToPdf': { args: [jobId: string, fileId: string]; result: ConvertResult }
  /** M5: pick PDFs to take pages from (insert, merge). Not added to recent files. */
  'files:choosePdfs': { args: [title: string, multiple: boolean]; result: FileHandle[] }
  'files:openRecent': { args: [path: string]; result: FileHandle | null }
  'files:read': { args: [id: string]; result: ArrayBuffer }
  /** `backup: false` skips the .bak (a redacted save: it would keep the unredacted file, M10). */
  'files:save': { args: [id: string, bytes: ArrayBuffer, opts?: { backup: boolean }]; result: SaveResult }
  /**
   * Export Text (M2), step 1: ask where to save. Returns an id for that path
   * (the renderer never names paths) or null if cancelled.
   */
  'files:chooseTextPath': {
    args: [suggestedName: string, kind: 'txt' | 'md' | 'html' | 'docx' | 'xfdf' | 'formdata']
    result: { readonly id: string; readonly name: string } | null
  }
  /** File > Import Form Data (M6): a JSON, FDF or XFDF file's bytes (at most 20 MB), or null. */
  'files:openFormData': {
    args: []
    result: { readonly name: string; readonly bytes: ArrayBuffer } | { readonly error: string } | null
  }
  /** File > Import Annotations (M4): pick an XFDF file; its text (at most 20 MB), or null. */
  'files:openXfdf': {
    args: []
    result: { readonly name: string; readonly text: string } | { readonly error: string } | null
  }
  /** Step 2: write UTF-8 text atomically to the chosen path. */
  'files:writeTextTo': { args: [id: string, text: string]; result: TextSaveResult }
  /** M14: bytes (a Word file) to a path chosen with files:chooseTextPath. */
  'files:writeBytesTo': { args: [id: string, bytes: ArrayBuffer]; result: TextSaveResult }
  /**
   * Save As / Save a Copy, step 1: ask where (defaulting next to `currentId`'s
   * file). Returns a grant for the chosen path, or null if cancelled. Step 2
   * is files:save to that handle.
   */
  'files:chooseSavePath': {
    /** `suggestedName` for a document without a file (M5). */
    args: [currentId: string | null, purpose: SavePurpose, suggestedName?: string]
    result: FileHandle | null
  }
  /** Opens an http(s)/mailto URL in the system browser or mail app; false if refused. */
  'shell:openExternal': { args: [url: string]; result: boolean }
  /** Copy (M2): the renderer can't reliably write the clipboard from a sandbox. */
  'clipboard:writeText': { args: [text: string]; result: undefined }
  /** Custom image stamps (M4): the library in userData/stamps. */
  'stamps:list': { args: []; result: StampEntry[] }
  /** Asks for a PNG or JPEG and copies it into the library; null if cancelled. */
  'stamps:add': { args: []; result: StampAddResult | null }
  'stamps:read': { args: [id: string]; result: ArrayBuffer }
  'stamps:remove': { args: [id: string]; result: undefined }
  /** The signature library (M7) in userData/signatures. */
  'signatures:list': { args: []; result: SignatureLibrary }
  'signatures:add': {
    args: [kind: SignatureKind, source: SignatureSource, payload: SignaturePayload]
    result: SignatureEntry
  }
  'signatures:read': { args: [id: string]; result: SignaturePayload }
  'signatures:remove': { args: [id: string]; result: undefined }
  /** Deletes the whole library (offered when it is locked). */
  'signatures:clear': { args: []; result: undefined }
  /** Edit Content (M8): asks for a PNG or JPEG to place, and returns its bytes; null if cancelled. */
  'content:pickImage': { args: []; result: PickedImage | null }
  /** System fonts (M8): every installed face, scanned once per run. */
  'fonts:system': { args: []; result: SystemFontInfo[] }
  /** A system font's file, only for a face from that list whose licence allows embedding. */
  'fonts:read': { args: [path: string]; result: ArrayBuffer }
  /** Asks for a PNG or JPEG of a signature and returns its bytes; null if cancelled. */
  'signatures:pickImage': { args: []; result: PickedImage | null }
  /** The root certificates PaperTidy trusts (DER): Node's copy of the Mozilla list, offline (M9). */
  'signing:trustRoots': { args: []; result: ArrayBuffer[] }
  /**
   * Signs bytes the engine prepared with a Digital ID (M9). Null when its
   * passphrase isn't known this session (unlock it first).
   */
  'signing:sign': {
    args: [id: string, prepared: ArrayBuffer, signingTime: string]
    result: ArrayBuffer | null
  }
  /** Digital IDs (M9) in userData/identities. Keys and passphrases stay in main. */
  'identities:list': { args: []; result: DigitalIdList }
  /** A new self-signed ID; throws with a readable message for bad details. */
  'identities:create': { args: [spec: NewDigitalId]; result: DigitalId }
  /** Asks for a .p12/.pfx file; main keeps it under `token` for identities:import. Null if cancelled. */
  'identities:pickFile': { args: []; result: { token: string; name: string } | null }
  'identities:import': {
    args: [token: string, passphrase: string, remember: boolean]
    result: IdentityResult
  }
  'identities:unlock': { args: [id: string, passphrase: string, remember: boolean]; result: IdentityResult }
  /** Forgets the passphrase (stored and this session's). */
  'identities:forget': { args: [id: string]; result: undefined }
  'identities:remove': { args: [id: string]; result: undefined }
  /** Asks where to save the ID's certificate (.cer, DER); the saved file's name, or null if cancelled. */
  'identities:exportCertificate': { args: [id: string]; result: string | null }
  /** OCR languages the user added (M11), in userData/tessdata. */
  'ocr:listModels': { args: []; result: OcrModel[] }
  /** Asks for a .traineddata file and adds it; null if cancelled. Throws a readable message if unusable. */
  'ocr:importModel': { args: []; result: OcrModel | null }
  'ocr:removeModel': { args: [code: string]; result: undefined }
  /** Crash recovery: write the document's current bytes aside (replaces its previous entry). */
  /** `fileId` is a file grant, or "new:<key>" for a document without a file (M5; `name` then names it). */
  'recovery:write': { args: [fileId: string, bytes: ArrayBuffer, name?: string]; result: undefined }
  /** The document was saved or closed: its recovery entry goes. */
  'recovery:remove': { args: [fileId: string]; result: undefined }
  /** Entries left by an earlier run that didn't quit cleanly (read at startup). */
  'recovery:pending': { args: []; result: RecoveryEntry[] }
  /** Restore an entry: a grant for its original file plus the recovered bytes. */
  'recovery:restore': {
    args: [id: string]
    /** No handle for a document that had no file. */
    result: { readonly handle: FileHandle | null; readonly name: string; readonly bytes: ArrayBuffer } | null
  }
  'recovery:discard': { args: [id: string]; result: undefined }
  /** Destructive operations (M3): keep a full copy of the document for undo. Returns its id. */
  'snapshot:create': { args: [bytes: ArrayBuffer]; result: string }
  'snapshot:read': { args: [id: string]; result: ArrayBuffer }
  'snapshot:delete': { args: [id: string]; result: undefined }
  /** The files open in tabs, to watch for changes by other programs. */
  'files:watch': { args: [fileIds: string[]]; result: undefined }
  /** An open file with unsaved changes was changed elsewhere: Reload (lose them) or Keep PaperTidy's version. */
  'dialog:confirmExternalChange': { args: [name: string]; result: 'reload' | 'keep' }
  /**
   * A change would invalidate a document's digital signatures (M9): go ahead?
   * `rewrite` when the whole file is rewritten (the signatures stop verifying).
   */
  'dialog:confirmBreakSignatures': {
    args: [name: string, action: string, count: number, rewrite: boolean]
    result: boolean
  }
  /** Asks Save / Don't Save / Cancel for documents with unsaved changes (native dialog). */
  'dialog:confirmUnsaved': { args: [names: string[]]; result: UnsavedChoice }
  /** Whether any open document has unsaved changes (window close guard, macOS edited dot). */
  'window:setDirty': { args: [dirty: boolean]; result: undefined }
  /** Answer to window:closeRequested: close now (true) or stay open. */
  'window:closeResponse': { args: [proceed: boolean]; result: undefined }
  /** Presentation mode: full screen on/off for the calling window. */
  'window:setFullScreen': { args: [on: boolean]; result: undefined }
  'viewState:get': { args: [fileId: string]; result: SavedView | null }
  'viewState:set': { args: [fileId: string, view: SavedView]; result: undefined }
  /** The active document's undo/redo labels, for the Edit menu. */
  'menu:setState': { args: [state: MenuState]; result: undefined }
  /** M19: the application menu's runnable items, as they are now. */
  'menu:snapshot': { args: []; result: MenuEntry[] }
  /** M19: runs a menu item from the palette; false when it's gone or disabled. */
  'menu:run': { args: [key: string]; result: boolean }
  /** M19: the next key press goes to the shortcut editor (shortcuts:pressed), not the menu. */
  'shortcuts:record': { args: [on: boolean]; result: undefined }
  /** M19: Preferences > Make PaperTidy the Default PDF App (as far as the system allows). */
  'app:makeDefault': { args: []; result: { readonly ok: boolean; readonly message: string } }
  'recent:list': { args: []; result: RecentFile[] }
  'recent:clear': { args: []; result: undefined }
  /** M21: shows a file PaperTidy was given in the system's file manager (a tab's Show in Folder). */
  'files:reveal': { args: [fileId: string]; result: undefined }
  /** M19: pins or unpins a recent file (by its path, which must be in the list). */
  'recent:pin': { args: [path: string, pinned: boolean]; result: RecentFile[] }
  /** M19: removes a file from the list (and its thumbnail). */
  'recent:remove': { args: [path: string]; result: RecentFile[] }
  /** M19: a recent file's page-1 thumbnail (PNG), or null. */
  'recent:thumbnail': { args: [path: string]; result: ArrayBuffer | null }
  /** M19: stores page 1 of an open file (by its handle) as its thumbnail, if it's in the list. */
  'recent:setThumbnail': { args: [fileId: string, png: ArrayBuffer]; result: undefined }
  /** M19: the card's menu (Open, Pin/Unpin, Show in Folder, Remove); the choice comes back. */
  'recent:contextMenu': {
    args: [path: string]
    result: 'open' | 'pin' | 'unpin' | 'reveal' | 'remove' | null
  }
  'settings:get': { args: []; result: Settings }
  'settings:update': { args: [patch: SettingsPatch]; result: Settings }
}

export type IpcChannel = keyof IpcContract

/** Main → renderer push events. */
export interface IpcEvents {
  /** Files to open that arrived outside the renderer (argv, second instance, macOS open-file). */
  'files:openRequested': FileHandle[]
  'menu:command': MenuCommand
  /**
   * The window is closing (or the app quitting) while documents have unsaved
   * changes. The renderer asks the user and answers with window:closeResponse.
   */
  'window:closeRequested': null
  /** Another program changed or deleted an open file (checked every 3 s and on focus). */
  'files:changedOnDisk': { readonly fileId: string; readonly change: ExternalChange }
  /** Settings changed outside the renderer (e.g. Theme in the View menu). */
  'settings:changed': Settings
  /** M19: the recent list changed (opened, pinned, removed, cleared). */
  'recent:changed': null
  /** M19: the key press recorded for the shortcut editor. */
  'shortcuts:pressed': KeyPress
  /** M18: a file in the watched folder is ready (granted). */
  'watch:file': { readonly handle: FileHandle; readonly where: string }
}

/** Menu items handled in the renderer. */
export type MenuCommand =
  | 'closeTab'
  | 'nextTab'
  | 'prevTab'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomActual'
  | 'zoomFitWidth'
  | 'zoomFitPage'
  | 'viewBack'
  | 'viewForward'
  | 'toggleSidebar'
  | 'toggleNight'
  | 'presentation'
  | 'selectAll'
  | 'find'
  | 'findNext'
  | 'findPrev'
  | 'exportTxt'
  | 'exportMd'
  | 'undo'
  | 'redo'
  | 'deleteSelection'
  | 'toggleCommentToolbar'
  | 'toggleFillSign'
  | 'toggleEditContent'
  | 'toggleRedact'
  | 'applyRedactions'
  | 'sanitizeDocument'
  | 'recognizeText'
  | 'optimizeDocument'
  | 'documentProperties'
  | 'documentSecurity'
  | 'newDocument'
  | 'imagesToPdf'
  | 'pasteImagePage'
  | 'htmlToPdf'
  | 'urlToPdf'
  | 'officeToPdf'
  | 'compareDocuments'
  | 'compareWithSaved'
  | 'addBookmark'
  | 'bookmarksFromHeadings'
  | 'addAttachment'
  | 'print'
  | 'actions'
  | 'runAction'
  | 'watchFolder'
  | 'commandPalette'
  | 'shortcuts'
  | 'moveTabLeft'
  | 'moveTabRight'
  | 'toggleSplit'
  | 'exportPageImages'
  | 'exportEmbeddedImages'
  | 'exportHtml'
  | 'exportDocx'
  | 'addWatermark'
  | 'removeWatermarks'
  | 'addHeaderFooter'
  | 'addPageNumbers'
  | 'removeHeaderFooter'
  | 'addBackground'
  | 'removeBackgrounds'
  | 'addBates'
  | 'removeBates'
  | 'flattenSignatures'
  | 'signWithCertificate'
  | 'preferences'
  | 'flattenAll'
  | 'flattenSelected'
  | 'exportXfdf'
  | 'importXfdf'
  | 'save'
  | 'saveAs'
  | 'saveCopy'
  | 'rotatePageRight'
  | 'rotatePageLeft'
  | 'organizePages'
  | 'insertBlankPages'
  | 'insertFromFile'
  | 'extractPages'
  | 'splitDocument'
  | 'mergeFiles'
  | 'cropPages'
  | 'resizePagesDialog'
  | 'nUp'
  | 'pageLabels'
  | 'toggleFieldHighlight'
  | 'resetForm'
  | 'importFormData'
  | 'exportFormData'
  | 'prepareForm'
  | 'flattenForm'
  | 'deletePages'
  | 'duplicatePages'
  | 'movePages'

export type IpcEventChannel = keyof IpcEvents
