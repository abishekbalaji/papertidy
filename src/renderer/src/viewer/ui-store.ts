import { create } from 'zustand'

export type SidebarTab =
  'thumbnails' | 'outline' | 'search' | 'annotations' | 'signatures' | 'attachments' | 'layers'

interface UiState {
  readonly sidebarOpen: boolean
  readonly sidebarWidth: number
  readonly sidebarTab: SidebarTab
  /** Night reading: page colours inverted (UI theme unaffected). */
  readonly night: boolean
  /** The resolved UI theme (system setting already applied). */
  readonly dark: boolean
  /** Document shown in presentation mode, if any. */
  readonly presenting: string | null
}

export const SIDEBAR_MIN = 140
export const SIDEBAR_MAX = 480

/** App-wide viewer chrome state (shared by all tabs). */
export const useUi = create<UiState>(() => ({
  sidebarOpen: true,
  sidebarWidth: 200,
  sidebarTab: 'thumbnails',
  night: false,
  dark: false,
  presenting: null
}))

export const ui = {
  toggleSidebar(): void {
    useUi.setState((s) => ({ sidebarOpen: !s.sidebarOpen }))
  },
  setSidebarWidth(w: number): void {
    useUi.setState({ sidebarWidth: Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w))) })
  },
  setSidebarTab(tab: SidebarTab): void {
    useUi.setState({ sidebarTab: tab, sidebarOpen: true })
  },
  toggleNight(): void {
    useUi.setState((s) => ({ night: !s.night }))
  },
  present(docId: string | null): void {
    useUi.setState({ presenting: docId })
  }
}
