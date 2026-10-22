import { create } from 'zustand'
import type { FieldInfo } from '@shared/engine-types'
import type { RenderService } from '../render-service'

// --- fields per page, by content version (like annotations, D-026) -----------------

const lists = new Map<string, readonly FieldInfo[]>()
const pending = new Map<string, Promise<readonly FieldInfo[]>>()
const key = (docId: string, page: number, version: number): string => `${docId}|${page}|${version}`

/** The page's fields for this content version (loaded once). */
export function loadFields(
  render: RenderService,
  docId: string,
  page: number,
  version: number
): Promise<readonly FieldInfo[]> {
  const k = key(docId, page, version)
  const have = lists.get(k)
  if (have) return Promise.resolve(have)
  let p = pending.get(k)
  if (!p) {
    const request: Promise<readonly FieldInfo[]> = render.host.pageFields(docId, page).then((r) => {
      const list = r.ok ? r.value : []
      if (pending.get(k) !== request) return list
      pending.delete(k)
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

export function forgetFields(docId: string): void {
  for (const k of [...lists.keys()]) if (k.startsWith(`${docId}|`)) lists.delete(k)
  for (const k of [...pending.keys()]) if (k.startsWith(`${docId}|`)) pending.delete(k)
}

// --- which field is being edited; field highlighting --------------------------------------

export interface FieldAt {
  readonly docId: string
  readonly page: number
  readonly id: number
}

interface FormUi {
  /** The field whose editor is open (text, editable combo, list box). */
  readonly editing: FieldAt | null
  /** Tint fields and outline required ones (on by default, like Acrobat). */
  readonly highlight: boolean
}

export const useFormUi = create<FormUi>(() => ({ editing: null, highlight: true }))

export const formUi = {
  edit(at: FieldAt): void {
    useFormUi.setState({ editing: at })
  },
  stopEditing(): void {
    if (useFormUi.getState().editing) useFormUi.setState({ editing: null })
  },
  isEditing(at: FieldAt): boolean {
    const e = useFormUi.getState().editing
    return e?.docId === at.docId && e.page === at.page && e.id === at.id
  },
  toggleHighlight(): void {
    useFormUi.setState((s) => ({ highlight: !s.highlight }))
  },
  forgetDoc(docId: string): void {
    if (useFormUi.getState().editing?.docId === docId) useFormUi.setState({ editing: null })
    forgetFields(docId)
  }
}
