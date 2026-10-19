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
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export type SchedulerEvent =
  | { readonly type: 'rendered'; readonly key: RenderKey }
  | { readonly type: 'failed'; readonly key: RenderKey; readonly error: EngineError }
  | { readonly type: 'slow'; readonly docId: string; readonly page: number }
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
  private readonly wanted = new Map<string, RenderJob[]>()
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

  /** Replaces what the viewer currently wants for a document. */
  setWanted(docId: string, jobs: readonly RenderJob[]): void {
    this.wanted.set(
      docId,
      [...jobs].sort((a, b) => a.priority - b.priority)
    )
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

  private next(docId: string): RenderJob | undefined {
    return this.wanted
      .get(docId)
      ?.find((j) => !this.cache.has(j) && !this.failed.has(keyString(j)) && !this.isSlow(j.docId, j.page))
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
