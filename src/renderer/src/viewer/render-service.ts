import type { EngineHost } from '../engine-host/engine-host'
import { RenderCache, type RenderKey } from './core/render-cache'
import { RenderScheduler, type SchedulerEvent } from './core/scheduler'

/** A render that takes longer than this is treated as stuck (D-011). */
export const RENDER_DEADLINE_MS = 4000

/**
 * The renderer's single render cache + scheduler, shared by all tabs so the
 * memory budget is global. `restart` reopens a document on a fresh worker.
 */
export class RenderService {
  readonly cache: RenderCache<ImageBitmap>
  readonly scheduler: RenderScheduler<ImageBitmap>

  constructor(
    readonly host: EngineHost,
    restart: (docId: string) => Promise<void>,
    budgetMB: number
  ) {
    this.cache = new RenderCache<ImageBitmap>(budgetMB * 1024 * 1024)
    this.scheduler = new RenderScheduler<ImageBitmap>(
      {
        render: async (k: RenderKey) => {
          const r = await host.renderPage(k.docId, k.page, k.scale, k.rotation, k.tile)
          return r.ok ? { ok: true, value: r.value.bitmap } : r
        },
        restart
      },
      this.cache,
      RENDER_DEADLINE_MS
    )
  }

  on(listener: (e: SchedulerEvent) => void): () => void {
    return this.scheduler.on(listener)
  }

  forgetDoc(docId: string): void {
    this.scheduler.forgetDoc(docId)
    this.cache.deleteDoc(docId)
  }

  setBudgetMB(mb: number): void {
    this.cache.setBudget(mb * 1024 * 1024)
  }
}
