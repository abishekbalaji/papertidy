import { create } from 'zustand'
import type { DocInfo, EngineError } from '@shared/engine-types'
import type { FileHandle } from '@shared/ipc'
import type { EngineHost } from '../engine-host/engine-host'

export type TabStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'password'; readonly error: string | null; readonly submitting: boolean }
  | { readonly kind: 'ready'; readonly info: DocInfo }
  | { readonly kind: 'error'; readonly error: EngineError; readonly canReopen: boolean }

export interface Tab {
  /** Also the engine docId. */
  readonly id: string
  readonly handle: FileHandle
  readonly status: TabStatus
  readonly page: number
}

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
  message: "Folio couldn't read this file.",
  detail
})

/**
 * Opens documents in tabs and drives each through loading → (password) →
 * ready | error. File bytes stay outside React state, keyed by tab id, so a
 * crashed tab can be reopened without reading the disk again.
 */
export class DocumentController {
  private readonly bytes = new Map<string, ArrayBuffer>()
  private nextId = 1

  constructor(
    private readonly host: EngineHost,
    private readonly notifyError: (title: string, message: string) => void
  ) {
    host.onCrash((docId, error) => {
      patchTab(docId, { status: { kind: 'error', error, canReopen: true } })
    })
  }

  async open(handles: readonly FileHandle[]): Promise<void> {
    for (const handle of handles) {
      const existing = useDocuments.getState().tabs.find((t) => t.handle.id === handle.id)
      if (existing) {
        this.activate(existing.id)
        continue
      }
      const id = `doc-${this.nextId++}`
      const tab: Tab = { id, handle, status: { kind: 'loading' }, page: 0 }
      useDocuments.setState((s) => ({ tabs: [...s.tabs, tab], activeId: id }))
      try {
        this.bytes.set(id, await window.folio.files.read(handle.id))
      } catch (err) {
        const error = readError(err instanceof Error ? err.message : String(err))
        patchTab(id, { status: { kind: 'error', error, canReopen: false } })
        this.notifyError(`Couldn't open ${handle.name}`, error.message)
        continue
      }
      await this.load(id)
    }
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
    this.host.close(id)
    this.bytes.delete(id)
    useDocuments.setState((s) => {
      const idx = s.tabs.findIndex((t) => t.id === id)
      const tabs = s.tabs.filter((t) => t.id !== id)
      let activeId = s.activeId
      if (s.activeId === id) activeId = (tabs[Math.min(idx, tabs.length - 1)] ?? null)?.id ?? null
      return { tabs, activeId }
    })
  }

  closeActive(): void {
    const { activeId } = useDocuments.getState()
    if (activeId) this.close(activeId)
  }

  activate(id: string): void {
    useDocuments.setState({ activeId: id })
  }

  cycle(delta: 1 | -1): void {
    const { tabs, activeId } = useDocuments.getState()
    if (tabs.length === 0) return
    const idx = tabs.findIndex((t) => t.id === activeId)
    const next = tabs[(idx + delta + tabs.length) % tabs.length]
    if (next) this.activate(next.id)
  }

  setPage(id: string, page: number): void {
    const tab = useDocuments.getState().tabs.find((t) => t.id === id)
    if (tab?.status.kind !== 'ready') return
    patchTab(id, { page: Math.max(0, Math.min(tab.status.info.pageCount - 1, page)) })
  }

  private async load(id: string, password?: string): Promise<void> {
    const bytes = this.bytes.get(id)
    if (!bytes) return
    const r = await this.host.open(id, bytes, password)
    // The tab may have been closed while the engine was working.
    if (!useDocuments.getState().tabs.some((t) => t.id === id)) {
      this.host.close(id)
      return
    }
    if (r.ok) {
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
