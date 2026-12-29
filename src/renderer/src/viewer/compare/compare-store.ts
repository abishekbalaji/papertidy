import { create } from 'zustand'
import { DEFAULT_SENSITIVITY, type CompareResult } from '@shared/compare/compare'

/** One side of a comparison, as it was when the comparison started. */
export interface CompareSide {
  readonly name: string
  /** A hidden engine document (no tab) opened from the compared bytes, for rendering. */
  readonly docId: string
}

export interface CompareSession {
  readonly old: CompareSide
  readonly new: CompareSide
  readonly result: CompareResult
  /** Kept for Export Annotated PDF (M15). */
  readonly newBytes: Uint8Array
  readonly newPassword?: string
}

interface CompareState {
  /** Document > Compare Documents…: the dialog, with the New side preset to a tab. */
  readonly dialog: { readonly newTab: string | null } | null
  readonly session: CompareSession | null
  readonly mode: 'text' | 'visual'
  readonly sensitivity: number
  /** Index into the change list, or -1. */
  readonly current: number
}

export const useCompare = create<CompareState>(() => ({
  dialog: null,
  session: null,
  mode: 'text',
  sensitivity: DEFAULT_SENSITIVITY,
  current: -1
}))

export const compare = {
  get(): CompareState {
    return useCompare.getState()
  },
  isOpen(): boolean {
    return useCompare.getState().session !== null
  },
  openDialog(newTab: string | null): void {
    useCompare.setState({ dialog: { newTab } })
  },
  closeDialog(): void {
    useCompare.setState({ dialog: null })
  },
  show(session: CompareSession): void {
    useCompare.setState({ session, dialog: null, mode: 'text', current: -1 })
  },
  hide(): void {
    useCompare.setState({ session: null, current: -1 })
  },
  setMode(mode: 'text' | 'visual'): void {
    useCompare.setState({ mode, current: -1 })
  },
  setSensitivity(sensitivity: number): void {
    useCompare.setState({ sensitivity })
  },
  setCurrent(current: number): void {
    useCompare.setState({ current })
  }
}
