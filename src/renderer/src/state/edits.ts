import { create } from 'zustand'
import type { EditState } from '@shared/engine-types'

/** Before the engine has reported anything: a freshly opened, clean document. */
export const INITIAL_EDIT: EditState = {
  version: 1,
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
  position: 0,
  dirty: false
}

interface EditsState {
  /** Per tab (= engine docId), as last reported by the engine. */
  readonly docs: Readonly<Record<string, EditState>>
}

export const useEdits = create<EditsState>(() => ({ docs: {} }))

export const edits = {
  get(id: string): EditState {
    return useEdits.getState().docs[id] ?? INITIAL_EDIT
  },
  set(id: string, state: EditState): void {
    useEdits.setState((s) => ({ docs: { ...s.docs, [id]: state } }))
  },
  remove(id: string): void {
    useEdits.setState((s) => ({
      docs: Object.fromEntries(Object.entries(s.docs).filter(([k]) => k !== id))
    }))
  },
  isDirty(id: string): boolean {
    return edits.get(id).dirty
  }
}

export function useEditState(id: string | null): EditState {
  return useEdits((s) => (id ? s.docs[id] : undefined) ?? INITIAL_EDIT)
}
