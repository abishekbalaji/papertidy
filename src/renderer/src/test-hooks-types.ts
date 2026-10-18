import type { DocInfo, EngineResult, ViewRotation } from '../../shared/engine-types'

/** What E2E tests can call through `window.__folioTest`. Installed only with --folio-test-hooks. */
export interface FolioTestHooks {
  open(docId: string, bytes: ArrayBuffer, password?: string): Promise<EngineResult<DocInfo>>
  render(
    docId: string,
    page: number,
    scale: number,
    rotation?: ViewRotation
  ): Promise<EngineResult<{ width: number; height: number; renderMs: number; totalMs: number }>>
  close(docId: string): void
  exhaustMemory(docId: string): Promise<EngineResult<never>>
  stats(): { workers: number; docsPerWorker: number[] }
  crashes(): string[]
  devicePixelRatio(): number
}

declare global {
  interface Window {
    __folioTest?: FolioTestHooks
  }
}
