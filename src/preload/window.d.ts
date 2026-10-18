import type { FolioApi } from '../shared/api'

declare global {
  interface Window {
    readonly folio: FolioApi
  }
}

export {}
