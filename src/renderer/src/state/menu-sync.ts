import type { MenuState } from '@shared/ipc'
import { useDocuments } from './documents'
import { edits, useEdits } from './edits'

/** Keeps the native Edit menu's "Undo Rotate Page" / "Redo …" in step with the active document. */
export function startMenuSync(): () => void {
  let last = ''
  const sync = (): void => {
    const id = useDocuments.getState().activeId
    const e = id ? edits.get(id) : null
    const state: MenuState = {
      undoLabel: e?.canUndo ? (e.undoLabel ?? 'Change') : null,
      redoLabel: e?.canRedo ? (e.redoLabel ?? 'Change') : null
    }
    const key = JSON.stringify(state)
    if (key === last) return
    last = key
    void window.folio.menu.setState(state)
  }
  const offEdits = useEdits.subscribe(sync)
  const offDocs = useDocuments.subscribe(sync)
  sync()
  return () => {
    offEdits()
    offDocs()
  }
}
