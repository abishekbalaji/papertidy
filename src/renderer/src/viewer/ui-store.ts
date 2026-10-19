import { create } from 'zustand'

export type SidebarTab = 'thumbnails' | 'outline'

interface UiState {
  readonly sidebarOpen: boolean
  readonly sidebarWidth: number
  readonly sidebarTab: SidebarTab
}

export const SIDEBAR_MIN = 140
export const SIDEBAR_MAX = 480

/** App-wide viewer chrome state (shared by all tabs). */
export const useUi = create<UiState>(() => ({
  sidebarOpen: true,
  sidebarWidth: 200,
  sidebarTab: 'thumbnails'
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
  }
}
