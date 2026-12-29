import { create } from 'zustand'
import type { DocInfo, EngineError, EngineResult } from '@shared/engine-types'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../engine-host/engine-host'
import { DEFAULT_LAYOUT } from '../viewer/core/layout'
import { views } from '../viewer/view-store'
import { INITIAL_EDIT, edits } from './edits'

export type TabStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'password'; readonly error: string | null; readonly submitting: boolean }
  | { readonly kind: 'ready'; readonly info: DocInfo }
  | { readonly kind: 'error'; readonly error: EngineError; readonly canReopen: boolean }

export interface Tab {
  /** Also the engine docId. */
  readonly id: string
  /**
   * The file. A document that has no file yet (M5: extracted or merged
   * pages) has a stand-in: id "new:<random>", no path, its suggested name.
   */
  readonly handle: FileHandle
  /** No file yet: Save asks where (Save As), and the document starts unsaved. */
  readonly untitled: boolean
  readonly status: TabStatus
}

/** Handle ids of documents without a file (recovery keys them by this). */
export const isUntitledId = (handleId: string): boolean => handleId.startsWith('new:')

interface DocumentsState {
  readonly tabs: readonly Tab[]
  readonly activeId: string | null
}

export const useDocuments = create<DocumentsState>(() => ({ tabs: [], activeId: null }))

function patchTab(id: string, patch: Partial<Tab>): void {
  useDocuments.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }))
}

const readError = (detail: string): EngineError => ({
  code: 'UNKNOWN',
  message: "PaperTidy couldn't read this file.",
  detail
})

/**
 * Opens documents in tabs and drives each through loading → (password) →
 * ready | error. File bytes stay outside React state, keyed by tab id, so a
 * crashed tab can be reopened without reading the disk again.
 */
export class DocumentController {
  private readonly bytes = new Map<string, ArrayBuffer>()
  /** Kept in memory only, so a restarted worker can reopen the document (D-011). */
  private readonly passwords = new Map<string, string>()
  /**
   * Every password the tab has used, newest first (M13): after a security
   * change, reload and undo reopen either version of the document. Kept in
   * memory only.
   */
  private readonly known = new Map<string, string[]>()
  private readonly releaseListeners = new Set<(docId: string) => void>()
  private readonly closingListeners = new Set<(docId: string) => void>()
  /** Tabs opened from crash recovery: unsaved once loaded (maybe after a password). */
  private readonly recovered = new Set<string>()
  private nextId = 1

  constructor(
    private readonly host: EngineHost,
    private readonly notifyError: (title: string, message: string) => void
  ) {
    host.onCrash((docId, error) => {
      this.emitReleased(docId)
      patchTab(docId, { status: { kind: 'error', error, canReopen: true } })
    })
  }

  /** Called just before a tab closes, while its view state still exists (save position). */
  onClosing(listener: (docId: string) => void): () => void {
    this.closingListeners.add(listener)
    return () => this.closingListeners.delete(listener)
  }

  /** Called when a document's engine state goes away (closed or crashed): drop its renders. */
  onReleased(listener: (docId: string) => void): () => void {
    this.releaseListeners.add(listener)
    return () => this.releaseListeners.delete(listener)
  }

  /**
   * Kills the document's worker and reopens it on a fresh one, keeping the
   * tab and view as they are. Used when a render is stuck (D-011), only for
   * documents without unsaved changes: their content is then exactly the
   * bytes on disk, so the version (and every cached render) stays valid.
   * Undo history is lost.
   */
  async restartEngine(id: string): Promise<void> {
    const bytes = this.bytes.get(id)
    if (!bytes) return
    this.host.close(id)
    const version = views.get(id)?.version ?? 1
    const r = await this.openKnown(id, bytes, version)
    if (!r.ok) {
      patchTab(id, { status: { kind: 'error', error: r.error, canReopen: true } })
      return
    }
    const state = await this.host.editState(id)
    if (state.ok) edits.set(id, state.value)
  }

  async open(handles: readonly FileHandle[]): Promise<void> {
    for (const handle of handles) {
      const existing = useDocuments.getState().tabs.find((t) => t.handle.id === handle.id)
      if (existing) {
        this.activate(existing.id)
        continue
      }
      const id = `doc-${this.nextId++}`
      const tab: Tab = { id, handle, untitled: false, status: { kind: 'loading' } }
      useDocuments.setState((s) => ({ tabs: [...s.tabs, tab], activeId: id }))
      try {
        this.bytes.set(id, await window.papertidy.files.read(handle.id))
      } catch (err) {
        const error = readError(err instanceof Error ? err.message : String(err))
        patchTab(id, { status: { kind: 'error', error, canReopen: false } })
        this.notifyError(`Couldn't open ${handle.name}`, error.message)
        continue
      }
      await this.load(id)
    }
  }

  /**
   * Opens recovered bytes for `handle`'s file as an unsaved document. If the
   * file is already open, its tab shows the recovered version instead.
   */
  async openRecovered(handle: FileHandle, bytes: ArrayBuffer): Promise<string> {
    const existing = this.tabByHandle(handle.id)
    const id = existing?.id ?? `doc-${this.nextId++}`
    if (existing) {
      this.host.close(id)
      this.emitReleased(id)
      views.remove(id)
      patchTab(id, { status: { kind: 'loading' } })
      this.activate(id)
    } else {
      const tab: Tab = { id, handle, untitled: isUntitledId(handle.id), status: { kind: 'loading' } }
      useDocuments.setState((s) => ({ tabs: [...s.tabs, tab], activeId: id }))
    }
    // A crashed worker reopens these, not the older file on disk.
    this.bytes.set(id, bytes)
    this.recovered.add(id)
    await this.load(id)
    return id
  }

  /**
   * A new document without a file (M5: extracted, merged or N-up pages): a
   * tab named `name`, unsaved from the start. Save asks where to put it.
   */
  async openNew(name: string, bytes: ArrayBuffer): Promise<string> {
    const handle: FileHandle = { id: `new:${crypto.randomUUID()}`, path: '', name }
    return this.openRecovered(handle, bytes)
  }

  /** Size of the document's file (crash recovery skips huge ones). */
  sizeOf(id: string): number {
    return this.bytes.get(id)?.byteLength ?? 0
  }

  async submitPassword(id: string, password: string): Promise<void> {
    patchTab(id, { status: { kind: 'password', error: null, submitting: true } })
    await this.load(id, password)
  }

  async reopen(id: string): Promise<void> {
    patchTab(id, { status: { kind: 'loading' } })
    await this.load(id)
  }

  close(id: string): void {
    for (const l of this.closingListeners) l(id)
    this.recovered.delete(id)
    this.host.close(id)
    this.emitReleased(id)
    this.bytes.delete(id)
    this.passwords.delete(id)
    this.known.delete(id)
    views.remove(id)
    useDocuments.setState((s) => {
      const idx = s.tabs.findIndex((t) => t.id === id)
      const tabs = s.tabs.filter((t) => t.id !== id)
      let activeId = s.activeId
      if (s.activeId === id) activeId = (tabs[Math.min(idx, tabs.length - 1)] ?? null)?.id ?? null
      return { tabs, activeId }
    })
  }

  tab(id: string): Tab | undefined {
    return useDocuments.getState().tabs.find((t) => t.id === id)
  }

  /**
   * Reopens the document from new bytes (a destructive operation or its
   * undo) as `version`. The bytes on disk stay what they were.
   */
  async reload(id: string, bytes: ArrayBuffer, version: number): Promise<EngineResult<DocInfo>> {
    const r = await this.openKnown(id, bytes, version)
    if (r.ok) patchTab(id, { status: { kind: 'ready', info: r.value } })
    else patchTab(id, { status: { kind: 'error', error: r.error, canReopen: true } })
    return r
  }

  /**
   * Opens `bytes` with the passwords the tab knows, best first: the current
   * one, then the others (a permissions password before an open password,
   * as they were learned), then none. The one that worked becomes current.
   */
  private async openKnown(id: string, bytes: ArrayBuffer, version: number): Promise<EngineResult<DocInfo>> {
    const current = this.passwords.get(id)
    const tries = [...new Set([current, ...(this.known.get(id) ?? []), undefined])]
    let last: EngineResult<DocInfo> | null = null
    for (const pw of tries) {
      const r = await this.host.open(id, bytes, pw, version)
      if (r.ok || (r.error.code !== 'PASSWORD_REQUIRED' && r.error.code !== 'WRONG_PASSWORD')) {
        if (r.ok) {
          if (pw === undefined) this.passwords.delete(id)
          else this.passwords.set(id, pw)
        }
        return r
      }
      last = r
    }
    return last ?? (await this.host.open(id, bytes, current, version))
  }

  /** Remembers `password` for the tab (newest first) and makes it current (M13). */
  addPassword(id: string, password: string): void {
    this.known.set(id, [password, ...(this.known.get(id) ?? []).filter((p) => p !== password)])
    this.passwords.set(id, password)
  }

  /**
   * Unlocks the open document with its permissions password (M13): its
   * restrictions are lifted for this session. False if that isn't the
   * permissions password.
   */
  async unlock(id: string, password: string): Promise<boolean> {
    const r = await this.host.authenticate(id, password)
    if (!r.ok) return false
    this.addPassword(id, password)
    patchTab(id, { status: { kind: 'ready', info: r.value } })
    return true
  }

  /** The password the document was opened with, if any (jobs reopen its bytes). */
  passwordOf(id: string): string | undefined {
    return this.passwords.get(id)
  }

  tabIds(): string[] {
    return useDocuments.getState().tabs.map((t) => t.id)
  }

  tabByHandle(handleId: string): Tab | undefined {
    return useDocuments.getState().tabs.find((t) => t.handle.id === handleId)
  }

  /** The tab now shows another file (Save As); a document without a file now has one. */
  setHandle(id: string, handle: FileHandle): void {
    patchTab(id, { handle, untitled: false })
  }

  /** The file's bytes as opened or last saved (they match the document while it is clean). */
  fileBytes(id: string): ArrayBuffer | undefined {
    return this.bytes.get(id)
  }

  /** What's on disk now (after a save): a restarted worker reopens these bytes. */
  setBytes(id: string, bytes: ArrayBuffer): void {
    if (this.bytes.has(id)) this.bytes.set(id, bytes)
  }

  closeActive(): void {
    const { activeId } = useDocuments.getState()
    if (activeId) this.close(activeId)
  }

  activate(id: string): void {
    useDocuments.setState({ activeId: id })
  }

  /** Moves a tab to `index` in the tab bar (M19: drag, or Ctrl+Shift+Page Up/Down). */
  move(id: string, index: number): void {
    useDocuments.setState((s) => {
      const tab = s.tabs.find((t) => t.id === id)
      if (!tab) return s
      const rest = s.tabs.filter((t) => t.id !== id)
      const at = Math.max(0, Math.min(rest.length, Math.round(index)))
      return { tabs: [...rest.slice(0, at), tab, ...rest.slice(at)] }
    })
  }

  /** The active tab one place left or right (wrapping stops at the ends). */
  moveActive(delta: 1 | -1): void {
    const { tabs, activeId } = useDocuments.getState()
    const idx = tabs.findIndex((t) => t.id === activeId)
    if (idx >= 0 && activeId) this.move(activeId, idx + delta)
  }

  cycle(delta: 1 | -1): void {
    const { tabs, activeId } = useDocuments.getState()
    if (tabs.length === 0) return
    const idx = tabs.findIndex((t) => t.id === activeId)
    const next = tabs[(idx + delta + tabs.length) % tabs.length]
    if (next) this.activate(next.id)
  }

  private emitReleased(docId: string): void {
    for (const l of this.releaseListeners) l(docId)
  }

  private async load(id: string, password?: string): Promise<void> {
    const bytes = this.bytes.get(id)
    if (!bytes) return
    // After a crash, carry on counting versions (D-014: render keys).
    const startVersion = (views.get(id)?.version ?? 0) + 1
    const r = await this.host.open(id, bytes, password, startVersion)
    // The tab may have been closed while the engine was working.
    if (!useDocuments.getState().tabs.some((t) => t.id === id)) {
      this.host.close(id)
      return
    }
    if (r.ok) {
      if (password !== undefined) this.addPassword(id, password)
      const sizes = await this.host.pageSizes(id)
      if (!sizes.ok) {
        patchTab(id, { status: { kind: 'error', error: sizes.error, canReopen: true } })
        return
      }
      if (this.recovered.delete(id)) await this.host.markDirty(id)
      const edit = await this.host.editState(id)
      const editState = edit.ok ? edit.value : INITIAL_EDIT
      edits.set(id, editState)
      const version = editState.version
      // Reopening after a crash keeps the reader where they were; a fresh
      // open restores where they left this file last time.
      const previous = views.get(id)
      const handleId = useDocuments.getState().tabs.find((t) => t.id === id)?.handle.id
      const saved =
        previous || !handleId || isUntitledId(handleId)
          ? null
          : await window.papertidy.viewState.get(handleId).catch(() => null)
      if (!previous && saved) {
        views.init(id, sizes.value, {
          version,
          page: saved.page,
          zoomMode: saved.zoomMode,
          layout: { ...DEFAULT_LAYOUT, zoom: saved.zoom, mode: saved.mode, coverPage: saved.coverPage }
        })
        patchTab(id, { status: { kind: 'ready', info: r.value } })
        return
      }
      views.init(
        id,
        sizes.value,
        previous
          ? { version, layout: previous.layout, zoomMode: previous.zoomMode, page: previous.page }
          : { version }
      )
      patchTab(id, { status: { kind: 'ready', info: r.value } })
      return
    }
    const { code, message } = r.error
    if (code === 'PASSWORD_REQUIRED') {
      patchTab(id, { status: { kind: 'password', error: null, submitting: false } })
    } else if (code === 'WRONG_PASSWORD') {
      patchTab(id, { status: { kind: 'password', error: message, submitting: false } })
    } else {
      patchTab(id, { status: { kind: 'error', error: r.error, canReopen: code === 'WORKER_CRASHED' } })
      const name = useDocuments.getState().tabs.find((t) => t.id === id)?.handle.name ?? 'file'
      this.notifyError(`Couldn't open ${name}`, message)
    }
  }
}
