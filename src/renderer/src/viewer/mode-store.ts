import { create } from 'zustand'
import { annotSelection } from './annotations/annotation-store'
import { tools, useTools } from './annotations/tool-store'
import { contentEdit, useContentEdit } from './content/content-store'
import { organizer, useOrganizer } from './core/organizer-store'
import { designer, useDesigner } from './forms/designer'
import { formUi } from './forms/form-store'
import { redact, useRedact } from './redact/redact-store'
import { selection } from './selection/selection'

/** Acrobat-style tool modes (M19, D-042): one at a time. */
export type ToolMode = 'view' | 'comment' | 'edit' | 'organize' | 'fill' | 'protect' | 'tools'

export const MODES: readonly { readonly id: ToolMode; readonly label: string; readonly hint: string }[] = [
  { id: 'view', label: 'View', hint: 'Read, with no tool' },
  { id: 'comment', label: 'Comment', hint: 'Highlight, notes, shapes, ink, stamps' },
  { id: 'edit', label: 'Edit', hint: 'Edit text and images, add watermarks and page text, prepare forms' },
  { id: 'organize', label: 'Organize', hint: 'Reorder, rotate, insert, extract and delete pages' },
  { id: 'fill', label: 'Fill & Sign', hint: 'Fill in forms, add text and marks, sign' },
  { id: 'protect', label: 'Protect', hint: 'Redact, sanitize, passwords and certificate signatures' },
  { id: 'tools', label: 'Tools', hint: 'Every other tool' }
]

/** The Tools mode's panel (the other modes are their toolbars). */
const useToolsPanel = create<{ readonly open: boolean }>(() => ({ open: false }))

interface Flags {
  readonly organizing: boolean
  readonly comment: boolean
  readonly fill: boolean
  readonly editing: boolean
  readonly designing: boolean
  readonly redacting: boolean
  readonly toolsPanel: boolean
}

const modeOf = (f: Flags): ToolMode =>
  f.organizing
    ? 'organize'
    : f.comment
      ? 'comment'
      : f.fill
        ? 'fill'
        : f.editing || f.designing
          ? 'edit'
          : f.redacting
            ? 'protect'
            : f.toolsPanel
              ? 'tools'
              : 'view'

/**
 * The current mode, read from the toolbars' own state, so the menu's
 * toggles, the mode bar and the palette always agree.
 */
export function currentMode(docId: string): ToolMode {
  return modeOf({
    organizing: organizer.isOpen(docId),
    comment: useTools.getState().toolbarOpen,
    fill: useTools.getState().fillSignOpen,
    editing: useContentEdit.getState().on,
    designing: useDesigner.getState().on,
    redacting: useRedact.getState().on,
    toolsPanel: useToolsPanel.getState().open
  })
}

export function useMode(docId: string): ToolMode {
  const organizing = useOrganizer((s) => s.open[docId] === true)
  const comment = useTools((s) => s.toolbarOpen)
  const fill = useTools((s) => s.fillSignOpen)
  const editing = useContentEdit((s) => s.on)
  const designing = useDesigner((s) => s.on)
  const redacting = useRedact((s) => s.on)
  const toolsPanel = useToolsPanel((s) => s.open)
  return modeOf({ organizing, comment, fill, editing, designing, redacting, toolsPanel })
}

export const useToolsPanelOpen = (): boolean => useToolsPanel((s) => s.open)

/** Leaves every mode (back to View). */
function leaveAll(docId: string): void {
  useTools.setState({ toolbarOpen: false, fillSignOpen: false, tool: 'select' })
  if (useContentEdit.getState().on) contentEdit.toggle()
  if (useRedact.getState().on) redact.toggle()
  if (useDesigner.getState().on) {
    formUi.stopEditing()
    designer.close()
  }
  if (organizer.isOpen(docId)) organizer.setOpen(docId, false)
  useToolsPanel.setState({ open: false })
}

export const modes = {
  /** Switches to `mode`, closing the others. `page` is where Organize starts. */
  set(docId: string, mode: ToolMode, page = 0): void {
    leaveAll(docId)
    switch (mode) {
      case 'view':
        return
      case 'comment':
        tools.toggleToolbar()
        return
      case 'fill':
        tools.toggleFillSign()
        return
      case 'edit':
        contentEdit.toggle()
        return
      case 'organize':
        // In the organizer, Delete means pages, not annotations.
        annotSelection.forgetDoc(docId)
        organizer.setOpen(docId, true, page)
        return
      case 'protect':
        redact.toggle()
        return
      case 'tools':
        useToolsPanel.setState({ open: true })
        return
    }
  },
  /** The menu's toggles: into `mode`, or back to View when already there. */
  toggle(docId: string, mode: ToolMode, page = 0): void {
    modes.set(docId, currentMode(docId) === mode ? 'view' : mode, page)
  },
  /** Edit mode's Prepare Form: the form designer instead of content editing. */
  prepareForm(docId: string): void {
    if (useDesigner.getState().on) {
      modes.set(docId, 'view')
      return
    }
    leaveAll(docId)
    formUi.stopEditing()
    designer.toggle()
  },
  /** Edit mode's Edit Text & Images, back from Prepare Form. */
  editContent(docId: string): void {
    modes.set(docId, 'edit')
  }
}

/** True while Escape has something nearer to undo than the mode. */
function escapeHasWork(docId: string, target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  const ce = useContentEdit.getState()
  const d = useDesigner.getState()
  return (
    el?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') !=
      null ||
    document.querySelector('[role="dialog"], [role="alertdialog"]') !== null ||
    selection.hasText() ||
    annotSelection.get().ids.length > 0 ||
    useTools.getState().tool !== 'select' ||
    ce.selected !== null ||
    ce.editing !== null ||
    ce.tool !== 'select' ||
    d.tool !== 'select' ||
    d.selected !== null ||
    (organizer.isOpen(docId) && organizer.selected(docId).length > 0)
  )
}

/**
 * Escape goes back to View (M19) when it has nothing else to do: no
 * selection, no tool but Select, no field or dialog, and no other handler
 * took the key. Returns the uninstaller.
 */
export function installEscapeToView(activeDoc: () => string | null): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
    const docId = activeDoc()
    if (!docId || currentMode(docId) === 'view' || escapeHasWork(docId, e.target)) return
    // After the other handlers: one that used Escape prevents the default.
    setTimeout(() => {
      if (!e.defaultPrevented && activeDoc() === docId) modes.set(docId, 'view')
    }, 0)
  }
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('keydown', onKey, true)
  }
}
