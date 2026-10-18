import { contextBridge } from 'electron'
import type { FolioApi } from '@shared/api'

// The only bridge between renderer and main. Keep it typed and minimal;
// slice 3 fills in the IPC contract.
const api: FolioApi = {
  platform: process.platform
}

contextBridge.exposeInMainWorld('folio', api)
