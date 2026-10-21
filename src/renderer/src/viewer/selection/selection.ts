import { create } from 'zustand'
import { toast } from 'sonner'
import type { PageText } from '@shared/engine-types'
import { orderRange, selectionText, type TextPos } from '@shared/text'
import type { RenderService } from '../render-service'

// --- page text, fetched once per page and kept in the renderer ---------------

const texts = new Map<string, PageText>()
const pending = new Map<string, Promise<PageText>>()

const key = (docId: string, page: number): string => `${docId}|${page}`

/** Page text if already loaded (synchronous, for pointer handling). */
export function peekPageText(docId: string, page: number): PageText | undefined {
  return texts.get(key(docId, page))
}

export function loadPageText(render: RenderService, docId: string, page: number): Promise<PageText> {
  const k = key(docId, page)
  const have = texts.get(k)
  if (have) return Promise.resolve(have)
  let p = pending.get(k)
  if (!p) {
    const request: Promise<PageText> = render.host.pageText(docId, page).then((r) => {
      const t = r.ok ? r.value : { page, lines: [] }
      // Forgotten meanwhile (the document changed): don't cache stale text.
      if (pending.get(k) !== request) return t
      pending.delete(k)
      texts.set(k, t)
      // Keep the renderer-side copy bounded (the worker has its own LRU).
      if (texts.size > 400) {
        const oldest = texts.keys().next().value
        if (oldest !== undefined) texts.delete(oldest)
      }
      return t
    })
    p = request
    pending.set(k, p)
  }
  return p
}

/** Forgets loaded page text of a document (or only of `pages`). */
export function forgetPageText(docId: string, pages?: readonly number[]): void {
  const only = pages ? new Set(pages.map((p) => key(docId, p))) : null
  const hit = (k: string): boolean => (only ? only.has(k) : k.startsWith(`${docId}|`))
  for (const k of [...texts.keys()]) if (hit(k)) texts.delete(k)
  for (const k of [...pending.keys()]) if (hit(k)) pending.delete(k)
}

// --- the selection ------------------------------------------------------------

interface SelectionState {
  readonly docId: string | null
  readonly anchor: TextPos | null
  readonly focus: TextPos | null
}

export const useSelection = create<SelectionState>(() => ({ docId: null, anchor: null, focus: null }))

export const selection = {
  set(docId: string, anchor: TextPos, focus: TextPos): void {
    useSelection.setState({ docId, anchor, focus })
  },
  setFocus(focus: TextPos): void {
    useSelection.setState({ focus })
  },
  clear(): void {
    useSelection.setState({ docId: null, anchor: null, focus: null })
  },
  /** Ordered [start, end) for a document, or null if empty. */
  range(docId: string): [TextPos, TextPos] | null {
    const s = useSelection.getState()
    if (s.docId !== docId || !s.anchor || !s.focus) return null
    const [a, b] = orderRange(s.anchor, s.focus)
    if (a.page === b.page && a.line === b.line && a.char === b.char) return null
    return [a, b]
  },
  hasText(): boolean {
    const { docId } = useSelection.getState()
    return docId !== null && selection.range(docId) !== null
  }
}

/** The selected text, loading any page text it spans first. */
export async function selectedText(render: RenderService): Promise<string> {
  const { docId } = useSelection.getState()
  if (!docId) return ''
  const r = selection.range(docId)
  if (!r) return ''
  const [start, end] = r
  const pages: PageText[] = []
  for (let p = start.page; p <= end.page; p++) pages.push(await loadPageText(render, docId, p))
  return selectionText(pages, start, end)
}

export async function copySelection(render: RenderService): Promise<void> {
  const text = await selectedText(render)
  if (!text) return
  try {
    await window.folio.clipboard.writeText(text)
  } catch {
    toast.error('Couldn’t copy to the clipboard.')
  }
}

/** Selects all text on a page (Ctrl+A in the page area). */
export async function selectPage(render: RenderService, docId: string, page: number): Promise<void> {
  const t = await loadPageText(render, docId, page)
  const last = t.lines.length - 1
  if (last < 0) {
    selection.clear()
    return
  }
  selection.set(
    docId,
    { page, line: 0, char: 0 },
    { page, line: last, char: t.lines[last]?.text.length ?? 0 }
  )
}
