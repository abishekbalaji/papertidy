/**
 * F6 / Shift+F6 (M19, D-042): moves the keyboard between the window's
 * regions, as in other desktop apps: the open documents' tabs, the tool
 * modes, the view toolbar, the sidebar, and the page. Each region's own
 * keys (arrows, Tab) work inside it. Regions not on screen are skipped.
 */
const REGIONS: readonly { readonly container: string; readonly focus: string }[] = [
  { container: '[role="tablist"][aria-label="Open documents"]', focus: '[role="tab"][tabindex="0"]' },
  { container: '[data-testid="mode-bar"]', focus: 'button[tabindex="0"]' },
  { container: '[role="toolbar"][aria-label="View"]', focus: 'button, input' },
  { container: '[data-testid="sidebar"]', focus: '[role="tab"][aria-selected="true"]' },
  { container: '[data-testid="viewer-scroll"]', focus: '' }
]

/** The active pane in a split view, else the whole window. */
const scope = (): ParentNode =>
  document.querySelector('[data-testid="split-pane"][data-active="true"]') ?? document

function target(i: number): HTMLElement | null {
  const r = REGIONS[i]
  if (!r) return null
  // The tab bar is outside the panes.
  const root = i === 0 ? document : scope()
  const container = root.querySelector<HTMLElement>(r.container)
  if (!container) return null
  return r.focus ? container.querySelector<HTMLElement>(r.focus) : container
}

export function installFocusRegions(): () => void {
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'F6' || e.ctrlKey || e.altKey || e.metaKey) return
    // Not over a dialog: it keeps the focus until it closes.
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    const active = document.activeElement
    const now = REGIONS.findIndex((r) => active?.closest(r.container))
    const step = e.shiftKey ? -1 : 1
    for (let k = 1; k <= REGIONS.length; k++) {
      const i =
        ((((now < 0 ? (step > 0 ? -1 : 0) : now) + step * k) % REGIONS.length) + REGIONS.length) %
        REGIONS.length
      const el = target(i)
      if (el) {
        e.preventDefault()
        el.focus()
        return
      }
    }
  }
  window.addEventListener('keydown', onKey)
  return () => {
    window.removeEventListener('keydown', onKey)
  }
}
