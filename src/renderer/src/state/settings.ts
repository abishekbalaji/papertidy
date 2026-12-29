import { create } from 'zustand'
import type { Settings } from '@shared/ipc'

/** The renderer's copy of the settings (main owns them), kept current from main. */
export const useSettings = create<{ readonly settings: Settings | null }>(() => ({ settings: null }))

export function setSettings(settings: Settings): void {
  useSettings.setState({ settings })
}

/** M7: flatten placed signatures when saving (on until the settings say otherwise). */
export function flattenSignaturesOnSave(): boolean {
  return useSettings.getState().settings?.flattenSignaturesOnSave ?? true
}

/** Author for new annotations: the setting, else "PaperTidy user". */
export function annotationAuthor(): string {
  return useSettings.getState().settings?.annotationAuthor || 'PaperTidy user'
}
