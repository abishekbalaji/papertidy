import { create } from 'zustand'
import type { FieldInfo, FieldKind } from '@shared/engine-types'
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

/** The open editor: its field and what's typed so far (a page re-render must not lose it). */
export interface Editing extends FieldAt {
  readonly draft: string | null
  readonly chosen: readonly string[] | null
  /** Just opened: select its text when it gets the focus. */
  readonly fresh: boolean
}

interface FormUi {
  /** The field whose editor is open (text, editable combo, list box). */
  readonly editing: Editing | null
  /**
   * The field that has (or should get) the keyboard focus. Page slots are
   * re-created when the page changes (D-026), so the form layer puts the
   * focus back from here.
   */
  readonly focus: (FieldAt & { readonly kind: FieldKind }) | null
  /** Tint fields and outline required ones (on by default, like Acrobat). */
  readonly highlight: boolean
}

export const useFormUi = create<FormUi>(() => ({ editing: null, focus: null, highlight: true }))

const same = (a: FieldAt | null, b: FieldAt): boolean =>
  a?.docId === b.docId && a.page === b.page && a.id === b.id

export const formUi = {
  edit(at: FieldAt): void {
    useFormUi.setState({
      editing: { docId: at.docId, page: at.page, id: at.id, draft: null, chosen: null, fresh: true },
      focus: null
    })
  },
  setDraft(draft: string): void {
    const e = useFormUi.getState().editing
    if (e) useFormUi.setState({ editing: { ...e, draft } })
  },
  setChosen(chosen: readonly string[]): void {
    const e = useFormUi.getState().editing
    if (e) useFormUi.setState({ editing: { ...e, chosen } })
  },
  opened(): void {
    const e = useFormUi.getState().editing
    if (e?.fresh) useFormUi.setState({ editing: { ...e, fresh: false } })
  },
  /** A check box, radio button or dropdown should have the focus. */
  focus(at: FieldAt, kind: FieldKind): void {
    useFormUi.setState({ focus: { docId: at.docId, page: at.page, id: at.id, kind }, editing: null })
  },
  /** The focus left the field for something else (not a page re-render). */
  blurred(at: FieldAt): void {
    if (same(useFormUi.getState().focus, at)) useFormUi.setState({ focus: null })
  },
  stopEditing(): void {
    if (useFormUi.getState().editing) useFormUi.setState({ editing: null })
  },
  isEditing(at: FieldAt): boolean {
    return same(useFormUi.getState().editing, at)
  },
  toggleHighlight(): void {
    useFormUi.setState((s) => ({ highlight: !s.highlight }))
  },
  forgetDoc(docId: string): void {
    const s = useFormUi.getState()
    if (s.editing?.docId === docId) useFormUi.setState({ editing: null })
    if (s.focus?.docId === docId) useFormUi.setState({ focus: null })
    forgetFields(docId)
  }
}
