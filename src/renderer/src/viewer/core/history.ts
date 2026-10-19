/**
 * A place in a document, robust to zoom and layout changes: a page and how
 * far down that page the top of the viewport is (0..1).
 */
export interface ViewLocation {
  readonly page: number
  readonly fraction: number
}

/**
 * Back/forward history of "big" moves (page box, links, outline, first/last),
 * like a browser's. Scrolling doesn't create entries.
 */
export class ViewHistory {
  private back: ViewLocation[] = []
  private fwd: ViewLocation[] = []

  constructor(private readonly limit = 100) {}

  /** Record where we were before a big move. Clears the forward stack. */
  push(from: ViewLocation): void {
    const last = this.back.at(-1)
    if (last && last.page === from.page && Math.abs(last.fraction - from.fraction) < 0.01) return
    this.back.push(from)
    if (this.back.length > this.limit) this.back.shift()
    this.fwd = []
  }

  /** Where to go back to, given where we are now; null if nothing. */
  goBack(current: ViewLocation): ViewLocation | null {
    const to = this.back.pop()
    if (!to) return null
    this.fwd.push(current)
    return to
  }

  goForward(current: ViewLocation): ViewLocation | null {
    const to = this.fwd.pop()
    if (!to) return null
    this.back.push(current)
    return to
  }

  canGoBack(): boolean {
    return this.back.length > 0
  }

  canGoForward(): boolean {
    return this.fwd.length > 0
  }
}
