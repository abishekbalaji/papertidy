import { flushSync } from 'react-dom'
import type { FieldRef } from '@shared/engine-types'
import type { EngineHost } from '../../engine-host/engine-host'
import { views } from '../view-store'
import { formUi, type FieldAt } from './form-store'

/** Every field in tab order, per document and page structure (page operations change it). */
interface Index {
  readonly structure: number
  readonly refs: Promise<readonly FieldRef[]>
  /** Once loaded: Tab can move without waiting. */
  ready: readonly FieldRef[] | null
}
const indexes = new Map<string, Index>()

function tabIndex(host: EngineHost, docId: string): Index {
  const structure = views.get(docId)?.structure ?? 0
  const have = indexes.get(docId)
  if (have?.structure === structure) return have
  const entry: Index = {
    structure,
    refs: host.formIndex(docId).then((r) => {
      const refs = r.ok ? r.value : []
      entry.ready = refs
      return refs
    }),
    ready: null
  }
  indexes.set(docId, entry)
  return entry
}

/** Loads the tab order ahead of the first Tab (a page with fields appeared). */
export function prefetchTabIndex(host: EngineHost, docId: string): void {
  tabIndex(host, docId)
}

export function forgetTabIndex(docId: string): void {
  indexes.delete(docId)
}

/** Fields Tab stops at: not read-only, not signature fields. */
const stop = (f: FieldRef): boolean => !f.readOnly && f.kind !== 'signature'

function nextOf(all: readonly FieldRef[], from: FieldAt, dir: 1 | -1): FieldRef | undefined {
  const refs = all.filter(stop)
  if (refs.length === 0) return undefined
  const i = refs.findIndex((f) => f.id === from.id)
  // From a field Tab doesn't stop at (read-only), start at the ends.
  const start = i >= 0 ? i : dir === 1 ? -1 : 0
  return refs[(start + dir + refs.length) % refs.length]
}

/**
 * Tab / Shift+Tab from a field (M6): the next or previous field in tab
 * order, across pages (wrapping around). Text fields, editable combos and
 * list boxes open their editor; others take the focus. With the order
 * already loaded this happens before the key event ends, so typing straight
 * on lands in the next field.
 */
export async function tabFrom(host: EngineHost, from: FieldAt, dir: 1 | -1): Promise<void> {
  const index = tabIndex(host, from.docId)
  const next = nextOf(index.ready ?? (await index.refs), from, dir)
  if (next) focusField(from.docId, next)
}

/** Opens or focuses a field; shows its page first if it isn't on screen. */
export function focusField(docId: string, f: FieldRef): void {
  const at = { docId, page: f.page, id: f.id }
  const el = document.querySelector<HTMLElement>(`[data-field-id="${f.id}"]`)
  if (!el) {
    // Its page isn't laid out yet: go there; the page's form layer finishes the job.
    formUi.focus(at, f.kind)
    views.jumpTo(docId, f.page, f.rect[0], Math.max(0, f.rect[1] - 40))
    return
  }
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  // Rendered now, so the editor has the focus before the next key arrives.
  if (opensEditor(f.kind, el))
    flushSync(() => {
      formUi.edit(at)
    })
  else {
    formUi.focus(at, f.kind)
    el.focus()
  }
}

/** Text fields, editable combos and list boxes are filled in an editor. */
export function opensEditor(kind: FieldRef['kind'], el?: HTMLElement): boolean {
  if (kind === 'text' || kind === 'list') return true
  // A combo box that takes typed text is a button until opened; a plain one is a native select.
  return kind === 'combo' && el?.tagName === 'BUTTON'
}
