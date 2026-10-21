import type { EngineError, EngineResult } from '@shared/engine-types'
import { keyString, type Bitmap, type RenderCache, type RenderKey } from './render-cache'

/** A render the viewer wants. Lower priority number = sooner. */
export interface RenderJob extends RenderKey {
  readonly priority: number
}

export interface RenderBackend<B extends Bitmap> {
  render(key: RenderKey): Promise<EngineResult<B>>
  /** Kills the document's worker and reopens the document (stuck render, D-011). */
  restart(docId: string): Promise<void>
  /**
   * False while restarting would lose work: unsaved edits live only in the
   * document's worker. A stuck render then just keeps going. Default: true.
   */
  canRestart?(docId: string): boolean
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export type SchedulerEvent =
  | { readonly type: 'rendered'; readonly key: RenderKey }
  | { readonly type: 'failed'; readonly key: RenderKey; readonly error: EngineError }
  | { readonly type: 'slow'; readonly docId: string; readonly page: number }
  /** Past the deadline, but the worker can't be restarted: still rendering. */
  | { readonly type: 'slow-waiting'; readonly docId: string; readonly page: number }
  | { readonly type: 'slow-allowed'; readonly docId: string; readonly page: number }
  | { readonly type: 'restarted'; readonly docId: string }

interface InFlight {
  readonly key: RenderKey
  readonly token: number
  readonly timer: unknown
}

/**
 * Decides what to render next, per document. One render in flight per
 * document (its worker is single-threaded anyway), so a stale request is
 * dropped simply by not sending it. A render that runs past the deadline
 * marks its page as slow and restarts the document's worker; slow pages are
 * skipped until the user asks to render them anyway.
 */
export class RenderScheduler<B extends Bitmap> {
  /** Wants per document per client (the page view, the thumbnail list, …). */
  private readonly wanted = new Map<string, Map<string, RenderJob[]>>()
  private readonly inFlight = new Map<string, InFlight>()
  private readonly restarting = new Set<string>()
  private readonly failed = new Set<string>()
  private readonly slow = new Set<string>()
  private readonly allowedSlow = new Set<string>()
  private readonly listeners = new Set<(e: SchedulerEvent) => void>()
  private nextToken = 1

  constructor(
    private readonly backend: RenderBackend<B>,
    private readonly cache: RenderCache<B>,
    private readonly deadlineMs: number,
    private readonly timers: Timers = globalThis
  ) {}

  on(listener: (e: SchedulerEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Replaces what one client currently wants for a document. Clients' wants
   * are merged by priority, so the thumbnail list doesn't clobber the page view.
   */
  setWanted(docId: string, jobs: readonly RenderJob[], client = 'main'): void {
    let byClient = this.wanted.get(docId)
    if (!byClient) {
      byClient = new Map()
      this.wanted.set(docId, byClient)
    }
    byClient.set(client, [...jobs])
    this.pump(docId)
  }

  isSlow(docId: string, page: number): boolean {
    const p = `${docId}|${page}`
    return this.slow.has(p) && !this.allowedSlow.has(p)
  }

  /** "Render anyway": renders the page without a deadline. */
  allowSlowPage(docId: string, page: number): void {
    this.allowedSlow.add(`${docId}|${page}`)
    this.emit({ type: 'slow-allowed', docId, page })
    this.pump(docId)
  }

  /**
   * Pages were added, removed or moved (M5): a render in flight is for an
   * old page number, so its result is dropped; marks kept by page number
   * (failed, slow) start over.
   */
  pagesMoved(docId: string): void {
    const f = this.inFlight.get(docId)
    if (f) this.timers.clearTimeout(f.timer)
    this.inFlight.delete(docId)
    for (const set of [this.failed, this.slow, this.allowedSlow]) {
      for (const k of [...set]) if (k.startsWith(`${docId}|`)) set.delete(k)
    }
    this.pump(docId)
  }

  /** Forget a document entirely (closed or reloaded). */
  forgetDoc(docId: string): void {
    const f = this.inFlight.get(docId)
    if (f) this.timers.clearTimeout(f.timer)
    this.inFlight.delete(docId)
    this.wanted.delete(docId)
    for (const set of [this.failed, this.slow, this.allowedSlow]) {
      for (const k of [...set]) if (k.startsWith(`${docId}|`)) set.delete(k)
    }
  }

  inFlightKey(docId: string): RenderKey | undefined {
    return this.inFlight.get(docId)?.key
  }

  private emit(e: SchedulerEvent): void {
    for (const l of this.listeners) l(e)
  }

  /** Highest-priority job across clients that still needs rendering (first wins ties). */
  private next(docId: string): RenderJob | undefined {
    let best: RenderJob | undefined
    for (const jobs of this.wanted.get(docId)?.values() ?? []) {
      for (const j of jobs) {
        if (best && j.priority >= best.priority) continue
        if (this.cache.has(j) || this.failed.has(keyString(j)) || this.isSlow(j.docId, j.page)) continue
        best = j
      }
    }
    return best
  }

  private pump(docId: string): void {
    if (this.inFlight.has(docId) || this.restarting.has(docId)) return
    const job = this.next(docId)
    if (!job) return
    const key: RenderKey = {
      docId: job.docId,
      version: job.version,
      page: job.page,
      scale: job.scale,
      rotation: job.rotation,
      ...(job.tile ? { tile: job.tile } : {})
    }
    const token = this.nextToken++
    const noDeadline = this.allowedSlow.has(`${docId}|${job.page}`)
    const timer = noDeadline
      ? undefined
      : this.timers.setTimeout(() => {
          void this.onDeadline(docId, token)
        }, this.deadlineMs)
    this.inFlight.set(docId, { key, token, timer })

    this.backend.render(key).then(
      (r) => {
        this.settle(docId, token, key, r)
      },
      (err: unknown) => {
        this.settle(docId, token, key, {
          ok: false,
          error: { code: 'UNKNOWN', message: 'Rendering failed.', detail: String(err) }
        })
      }
    )
  }

  private settle(docId: string, token: number, key: RenderKey, r: EngineResult<B>): void {
    const current = this.inFlight.get(docId)
    if (current?.token !== token) {
      // Superseded (deadline hit or document forgotten): just free the bitmap.
      if (r.ok) r.value.close()
      return
    }
    this.timers.clearTimeout(current.timer)
    this.inFlight.delete(docId)
    if (r.ok) {
      this.cache.set(key, r.value)
      this.emit({ type: 'rendered', key })
    } else {
      // Don't retry the same request in a loop; a new zoom/version is a new key.
      this.failed.add(keyString(key))
      this.emit({ type: 'failed', key, error: r.error })
    }
    this.pump(docId)
  }

  private async onDeadline(docId: string, token: number): Promise<void> {
    const current = this.inFlight.get(docId)
    if (current?.token !== token) return
    if (this.backend.canRestart?.(docId) === false) {
      // Leave the render running; its result still lands in settle().
      this.emit({ type: 'slow-waiting', docId, page: current.key.page })
      return
    }
    this.inFlight.delete(docId)
    this.slow.add(`${docId}|${current.key.page}`)
    this.emit({ type: 'slow', docId, page: current.key.page })
    this.restarting.add(docId)
    try {
      await this.backend.restart(docId)
    } finally {
      this.restarting.delete(docId)
    }
    this.emit({ type: 'restarted', docId })
    this.pump(docId)
  }
}
