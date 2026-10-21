import { create } from 'zustand'
import type { Settings } from '@shared/ipc'

/** The renderer's copy of the settings (main owns them), kept current from main. */
export const useSettings = create<{ readonly settings: Settings | null }>(() => ({ settings: null }))

export function setSettings(settings: Settings): void {
  useSettings.setState({ settings })
}

/** Author for new annotations: the setting, else "Folio user". */
export function annotationAuthor(): string {
  return useSettings.getState().settings?.annotationAuthor || 'Folio user'
}
