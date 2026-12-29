import { create } from 'zustand'
import { toast } from 'sonner'
import type { PageText } from '@shared/engine-types'
import { orderRange, selectionText, type TextPos } from '@shared/text/text'
import type { RenderService } from '../render-service'
import { withProgress } from '../../state/progress'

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

/**
 * The text of pages `from`..`to`, loaded one after another. A long run
 * shows progress with Cancel (rule 5; M21: Select All spans the whole
 * document); null when cancelled.
 */
export async function loadPagesText(
  render: RenderService,
  docId: string,
  from: number,
  to: number,
  label: string
): Promise<PageText[] | null> {
  return withProgress(label, async (signal, report) => {
    const pages: PageText[] = []
    for (let p = from; p <= to; p++) {
      if (signal.aborted) return null
      if (to > from) report(`${label} page ${p - from + 1} of ${to - from + 1}`)
      pages.push(await loadPageText(render, docId, p))
    }
    return pages
  })
}

/** The selected text, loading any page text it spans first; null when cancelled. */
export async function selectedText(render: RenderService): Promise<string | null> {
  const { docId } = useSelection.getState()
  if (!docId) return ''
  const r = selection.range(docId)
  if (!r) return ''
  const [start, end] = r
  const pages = await loadPagesText(render, docId, start.page, end.page, 'Copying…')
  return pages ? selectionText(pages, start, end) : null
}

export async function copySelection(render: RenderService): Promise<void> {
  const text = await selectedText(render)
  if (!text) return
  try {
    await window.papertidy.clipboard.writeText(text)
  } catch {
    toast.error('Couldn’t copy to the clipboard.')
  }
}

/**
 * Selects all the document's text (Ctrl+A in the page area, Edit > Select
 * All; M21): from the first page with text to the last. Pages are looked at
 * from each end until one has text, with progress for a long run of
 * scanned pages.
 */
export async function selectAll(render: RenderService, docId: string, pageCount: number): Promise<void> {
  const found = await withProgress('Finding the text…', async (signal) => {
    // Read each time: Cancel can come between pages.
    const stopped = (): boolean => signal.aborted
    const has = async (p: number): Promise<PageText | null> => {
      const t = await loadPageText(render, docId, p)
      return t.lines.length > 0 ? t : null
    }
    let first = -1
    for (let p = 0; p < pageCount && !stopped(); p++)
      if (await has(p)) {
        first = p
        break
      }
    if (first < 0) return null
    for (let p = pageCount - 1; p >= first && !stopped(); p--) {
      const t = await has(p)
      if (t) return { first, last: p, lastText: t }
    }
    return null
  })
  if (!found) {
    selection.clear()
    toast.message('No text to select', {
      description: 'The pages are pictures. Tools > Recognize Text (OCR) makes their text selectable.'
    })
    return
  }
  const lastLine = found.lastText.lines.length - 1
  selection.set(
    docId,
    { page: found.first, line: 0, char: 0 },
    { page: found.last, line: lastLine, char: found.lastText.lines[lastLine]?.text.length ?? 0 }
  )
}

/** Selects all text on a page. */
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
