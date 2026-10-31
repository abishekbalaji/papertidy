import { create } from 'zustand'
import type { AnnotInfo } from '@shared/engine-types'
import type { RenderService } from '../render-service'

// --- annotations per page, by content version ------------------------------

/** Loaded lists, keyed by doc, page and the page's content version (D-026). */
const lists = new Map<string, readonly AnnotInfo[]>()
const pending = new Map<string, Promise<readonly AnnotInfo[]>>()

const key = (docId: string, page: number, version: number): string => `${docId}|${page}|${version}`

/** The page's annotations if already loaded for this version (synchronous, for pointer handling). */
export function peekAnnotations(
  docId: string,
  page: number,
  version: number
): readonly AnnotInfo[] | undefined {
  return lists.get(key(docId, page, version))
}

/**
 * The page's newest loaded list, whatever its version: right after an edit
 * the new version's list may still be loading. Ids and what each annotation
 * allows stay the same; positions may not.
 */
export function latestAnnotations(docId: string, page: number): readonly AnnotInfo[] | undefined {
  const prefix = `${docId}|${page}|`
  let found: readonly AnnotInfo[] | undefined
  for (const [k, list] of lists) if (k.startsWith(prefix)) found = list
  return found
}

export function loadAnnotations(
  render: RenderService,
  docId: string,
  page: number,
  version: number
): Promise<readonly AnnotInfo[]> {
  const k = key(docId, page, version)
  const have = lists.get(k)
  if (have) return Promise.resolve(have)
  let p = pending.get(k)
  if (!p) {
    const request: Promise<readonly AnnotInfo[]> = render.host.pageAnnotations(docId, page).then((r) => {
      const list = r.ok ? r.value : []
      if (pending.get(k) !== request) return list
      pending.delete(k)
      // Older versions of this page are no use any more.
      for (const old of [...lists.keys()]) if (old.startsWith(`${docId}|${page}|`)) lists.delete(old)
      lists.set(k, list)
      if (lists.size > 600) {
        const oldest = lists.keys().next().value
        if (oldest !== undefined) lists.delete(oldest)
      }
      return list
    })
    p = request
    pending.set(k, p)
  }
  return p
}

export function forgetAnnotations(docId: string): void {
  for (const k of [...lists.keys()]) if (k.startsWith(`${docId}|`)) lists.delete(k)
  for (const k of [...pending.keys()]) if (k.startsWith(`${docId}|`)) pending.delete(k)
}

// --- the selection ----------------------------------------------------------

interface AnnotSelection {
  readonly docId: string | null
  readonly page: number
  /** Selected annotation ids, all on `page`. */
  readonly ids: readonly number[]
}

export const useAnnotSelection = create<AnnotSelection>(() => ({ docId: null, page: -1, ids: [] }))

export const annotSelection = {
  get(): AnnotSelection {
    return useAnnotSelection.getState()
  },
  /** Selects one annotation, or with `add` toggles it in a selection on the same page. */
  select(docId: string, page: number, id: number, add = false): void {
    const s = useAnnotSelection.getState()
    if (add && s.docId === docId && s.page === page) {
      const ids = s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id]
      useAnnotSelection.setState({ ids })
      return
    }
    useAnnotSelection.setState({ docId, page, ids: [id] })
  },
  /** Several annotations of one page at once (M21: a marquee); none clears. */
  selectMany(docId: string, page: number, ids: readonly number[]): void {
    if (ids.length === 0) annotSelection.clear()
    else useAnnotSelection.setState({ docId, page, ids: [...new Set(ids)] })
  },
  clear(): void {
    if (useAnnotSelection.getState().ids.length > 0)
      useAnnotSelection.setState({ docId: null, page: -1, ids: [] })
  },
  /** After the page changed (undo, delete): drop ids that no longer exist. */
  retain(docId: string, page: number, present: readonly AnnotInfo[]): void {
    const s = useAnnotSelection.getState()
    if (s.docId !== docId || s.page !== page) return
    const ids = s.ids.filter((id) => present.some((a) => a.id === id))
    if (ids.length !== s.ids.length)
      useAnnotSelection.setState(ids.length ? { ids } : { docId: null, page: -1, ids: [] })
  },
  forgetDoc(docId: string): void {
    if (useAnnotSelection.getState().docId === docId) annotSelection.clear()
  }
}

/** A note just placed with the note tool: its pop-up opens ready for typing. */
export const useFreshNote = create<{ readonly id: number | null }>(() => ({ id: null }))
