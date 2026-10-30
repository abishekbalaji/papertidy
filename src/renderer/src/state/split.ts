import { toast } from 'sonner'
import { create } from 'zustand'
import { useDocuments } from './documents'

/**
 * Split view (M19, D-042): two different documents side by side. The
 * active document is one of the two; clicking a pane makes it active, and
 * a tab picked shows in the active pane. Closing either ends the split.
 */
interface Split {
  /** The left and right documents, or null when not split. */
  readonly panes: readonly [string, string] | null
  /** The left pane's share of the width. */
  readonly ratio: number
}

export const useSplit = create<Split>(() => ({ panes: null, ratio: 0.5 }))

export const MIN_RATIO = 0.2

export const split = {
  /** View > Split View: the active document and the next tab, or off again. */
  toggle(): void {
    if (useSplit.getState().panes) {
      useSplit.setState({ panes: null })
      return
    }
    const { tabs, activeId } = useDocuments.getState()
    const at = tabs.findIndex((t) => t.id === activeId)
    const other = tabs[at + 1] ?? tabs[at - 1]
    if (!activeId || !other) {
      toast.message('Open a second document to see two side by side.')
      return
    }
    useSplit.setState({ panes: [activeId, other.id] })
  },
  setRatio(ratio: number): void {
    useSplit.setState({ ratio: Math.max(MIN_RATIO, Math.min(1 - MIN_RATIO, ratio)) })
  },
  /**
   * Keeps the split in step with the tabs: a document made active elsewhere
   * (its tab, the keyboard, a file opened) takes the active pane's place,
   * and closing either document ends the split. Returns the unsubscriber.
   */
  follow(): () => void {
    let previous = useDocuments.getState().activeId
    return useDocuments.subscribe((d) => {
      const panes = useSplit.getState().panes
      const was = previous
      previous = d.activeId
      if (!panes) return
      if (!panes.every((id) => d.tabs.some((t) => t.id === id))) {
        useSplit.setState({ panes: null })
        return
      }
      const now = d.activeId
      if (!now || panes.includes(now) || !was) return
      const [left, right] = panes
      if (was === left) useSplit.setState({ panes: [now, right] })
      else if (was === right) useSplit.setState({ panes: [left, now] })
    })
  }
}
