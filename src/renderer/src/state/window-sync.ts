import type { MenuState } from '@shared/ipc'
import { useDocuments } from './documents'
import { edits, useEdits } from './edits'

/**
 * Keeps main in step with the documents: the Edit menu's "Undo Rotate Page",
 * Save's enabled state, whether closing the window needs a prompt, and the
 * window title ("• name.pdf — PaperTidy" while unsaved).
 */
export function startWindowSync(): () => void {
  let lastMenu = ''
  let lastDirty: boolean | null = null
  let lastWatched = ''
  const sync = (): void => {
    const { tabs, activeId } = useDocuments.getState()
    const tab = tabs.find((t) => t.id === activeId)
    const ready = tab?.status.kind === 'ready'
    const e = tab && ready ? edits.get(tab.id) : null
    const state: MenuState = {
      undoLabel: e?.canUndo ? (e.undoLabel ?? 'Change') : null,
      redoLabel: e?.canRedo ? (e.redoLabel ?? 'Change') : null,
      hasDocument: ready,
      dirty: e?.dirty ?? false
    }
    const key = JSON.stringify(state)
    if (key !== lastMenu) {
      lastMenu = key
      void window.papertidy.menu.setState(state)
    }

    const anyDirty = tabs.some((t) => t.status.kind === 'ready' && edits.isDirty(t.id))
    if (anyDirty !== lastDirty) {
      lastDirty = anyDirty
      void window.papertidy.window.setDirty(anyDirty)
    }

    const files = tabs.filter((t) => !t.untitled).map((t) => t.handle.id)
    if (files.join('|') !== lastWatched) {
      lastWatched = files.join('|')
      void window.papertidy.files.watch(files)
    }

    document.title = tab ? `${state.dirty ? '• ' : ''}${tab.handle.name} — PaperTidy` : 'PaperTidy'
  }
  const offEdits = useEdits.subscribe(sync)
  const offDocs = useDocuments.subscribe(sync)
  sync()
  return () => {
    offEdits()
    offDocs()
  }
}
