import type { PaperTidyApi } from '../shared/api'

declare global {
  interface Window {
    readonly papertidy: PaperTidyApi
  }
}

export {}
