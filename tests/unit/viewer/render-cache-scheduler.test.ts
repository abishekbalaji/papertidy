import { describe, expect, it } from 'vitest'
import type { EngineResult } from '../../../src/shared/engine-types'
import { RenderCache, type Bitmap, type RenderKey } from '../../../src/renderer/src/viewer/core/render-cache'
import {
  RenderScheduler,
  type RenderJob,
  type SchedulerEvent,
  type Timers
} from '../../../src/renderer/src/viewer/core/scheduler'

class FakeBitmap implements Bitmap {
  closed = false
  constructor(
    readonly width: number,
    readonly height: number
  ) {}
  close(): void {
    this.closed = true
  }
}

const key = (page: number, scale = 1, extra: Partial<RenderKey> = {}): RenderKey => ({
  docId: 'd',
  version: 1,
  page,
  scale,
  rotation: 0,
  ...extra
})

describe('RenderCache', () => {
  it('evicts least-recently-used entries over the byte budget and closes them', () => {
    const cache = new RenderCache<FakeBitmap>(3 * 100 * 100 * 4)
    const bms = [0, 1, 2, 3].map(() => new FakeBitmap(100, 100))
    bms.slice(0, 3).forEach((b, i) => {
      cache.set(key(i), b)
    })
    cache.get(key(0)) // touch page 0: page 1 is now the oldest
    cache.set(key(3), bms[3] ?? new FakeBitmap(1, 1))
    expect(cache.has(key(1))).toBe(false)
    expect(bms[1]?.closed).toBe(true)
    expect([0, 2, 3].every((p) => cache.has(key(p)))).toBe(true)
    expect(cache.stats().bytes).toBe(3 * 100 * 100 * 4)
  })

  it('keeps a single entry that alone exceeds the budget', () => {
    const cache = new RenderCache<FakeBitmap>(10)
    const big = new FakeBitmap(100, 100)
    cache.set(key(0), big)
    expect(cache.has(key(0))).toBe(true)
    expect(big.closed).toBe(false)
  })

  it('replacing a key closes the old bitmap', () => {
    const cache = new RenderCache<FakeBitmap>(1e9)
    const a = new FakeBitmap(10, 10)
    cache.set(key(0), a)
    cache.set(key(0), new FakeBitmap(10, 10))
    expect(a.closed).toBe(true)
    expect(cache.stats().entries).toBe(1)
  })

  it('bestFor prefers the largest scale not above the target, ignoring tiles', () => {
    const cache = new RenderCache<FakeBitmap>(1e9)
    cache.set(key(0, 0.35), new FakeBitmap(1, 1))
    cache.set(key(0, 1), new FakeBitmap(1, 1))
    cache.set(key(0, 3), new FakeBitmap(1, 1))
    cache.set(key(0, 2, { tile: [0, 0, 10, 10] }), new FakeBitmap(1, 1))
    expect(cache.bestFor(key(0), 2)?.scale).toBe(1)
    expect(cache.bestFor(key(0), 0.1)?.scale).toBe(0.35)
    expect(cache.bestFor(key(1), 2)).toBeUndefined()
  })

  it('deleteDoc drops other versions; setBudget shrinks', () => {
    const cache = new RenderCache<FakeBitmap>(1e9)
    cache.set(key(0, 1, { version: 1 }), new FakeBitmap(10, 10))
    cache.set(key(0, 1, { version: 2 }), new FakeBitmap(10, 10))
    cache.deleteDoc('d', 2)
    expect(cache.stats().entries).toBe(1)
    cache.set(key(1, 1, { version: 2 }), new FakeBitmap(10, 10))
    cache.setBudget(400)
    expect(cache.stats().entries).toBe(1)
  })
})

/** Controllable fake engine + clock. */
function harness(deadline = 1000, canRestart?: () => boolean) {
  const pending: { key: RenderKey; resolve: (r: EngineResult<FakeBitmap>) => void }[] = []
  const restarts: string[] = []
  let restartResolve: (() => void) | undefined
  const timers: { fn: () => void; at: number; id: number }[] = []
  let now = 0
  let nextId = 1
  const fakeTimers: Timers = {
    setTimeout: (fn, ms) => {
      const id = nextId++
      timers.push({ fn, at: now + ms, id })
      return id
    },
    clearTimeout: (h) => {
      const i = timers.findIndex((t) => t.id === h)
      if (i >= 0) timers.splice(i, 1)
    }
  }
  const cache = new RenderCache<FakeBitmap>(1e9)
  const scheduler = new RenderScheduler<FakeBitmap>(
    {
      render: (k) => new Promise((resolve) => pending.push({ key: k, resolve })),
      restart: (docId) =>
        new Promise<void>((resolve) => {
          restarts.push(docId)
          restartResolve = resolve
        }),
      ...(canRestart ? { canRestart } : {})
    },
    cache,
    deadline,
    fakeTimers
  )
  const events: SchedulerEvent[] = []
  scheduler.on((e) => events.push(e))
  const flush = () => new Promise((r) => setTimeout(r, 0))
  return {
    scheduler,
    cache,
    pending,
    restarts,
    events,
    flush,
    finishRestart: () => restartResolve?.(),
    advance(ms: number) {
      now += ms
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= now) {
          timers.splice(timers.indexOf(t), 1)
          t.fn()
        }
      }
    },
    ok: (w = 10) => ({ ok: true as const, value: new FakeBitmap(w, w) })
  }
}

const job = (page: number, priority: number, scale = 1): RenderJob => ({ ...key(page, scale), priority })

describe('RenderCache versions (M4: per-page content versions)', () => {
  it('a newer version of a page replaces its older renders (all scales and tiles) but no other page', () => {
    const c = new RenderCache<FakeBitmap>(1e9)
    const old1 = new FakeBitmap(100, 130)
    const old2 = new FakeBitmap(50, 65)
    const tile = new FakeBitmap(10, 10)
    const other = new FakeBitmap(100, 130)
    c.set(key(0, 1), old1)
    c.set(key(0, 0.5), old2)
    c.set(key(0, 2, { tile: [0, 0, 10, 10] }), tile)
    c.set(key(1, 1), other)
    c.set(key(0, 0.5, { version: 2 }), new FakeBitmap(50, 65))
    expect([old1.closed, old2.closed, tile.closed, other.closed]).toEqual([true, true, true, false])
    expect(c.has(key(1, 1))).toBe(true)
  })

  it('staleFor offers the newest older render of the same shape, until the new one lands', () => {
    const c = new RenderCache<FakeBitmap>(1e9)
    c.set(key(0, 1), new FakeBitmap(100, 130))
    const page = { docId: 'd', version: 2, page: 0, rotation: 0 as const }
    expect(c.bestFor(page, 1)).toBeUndefined()
    expect(c.staleFor(page, 100 / 130)?.scale).toBe(1)
    // A rotated page has another shape: the stale render would look wrong.
    expect(c.staleFor(page, 130 / 100)).toBeUndefined()
    // Nothing newer than the page's own version counts as stale.
    expect(c.staleFor({ ...page, version: 1 }, 100 / 130)).toBeUndefined()
  })
})

describe('RenderScheduler', () => {
  it('renders one job at a time per document, in priority order', async () => {
    const h = harness()
    h.scheduler.setWanted('d', [job(2, 3), job(0, 0), job(1, 1)])
    expect(h.pending.map((p) => p.key.page)).toEqual([0])
    h.pending[0]?.resolve(h.ok())
    await h.flush()
    expect(h.pending.map((p) => p.key.page)).toEqual([0, 1])
    expect(h.cache.has(key(0))).toBe(true)
    expect(h.events[0]).toMatchObject({ type: 'rendered', key: { page: 0 } })
  })

  it('drops stale wants: only the latest set is rendered after the in-flight job', async () => {
    const h = harness()
    h.scheduler.setWanted('d', [job(0, 0), job(1, 1)])
    h.scheduler.setWanted('d', [job(50, 0), job(51, 1)]) // user scrolled far away
    h.pending[0]?.resolve(h.ok())
    await h.flush()
    expect(h.pending.map((p) => p.key.page)).toEqual([0, 50])
  })

  it('skips jobs already cached', async () => {
    const h = harness()
    h.cache.set(key(0), new FakeBitmap(1, 1))
    h.scheduler.setWanted('d', [job(0, 0), job(1, 1)])
    expect(h.pending.map((p) => p.key.page)).toEqual([1])
    await h.flush()
  })

  it('does not retry a failed key in a loop', async () => {
    const h = harness()
    h.scheduler.setWanted('d', [job(0, 0)])
    h.pending[0]?.resolve({ ok: false, error: { code: 'RENDER_TOO_LARGE', message: 'x' } })
    await h.flush()
    h.scheduler.setWanted('d', [job(0, 0)])
    expect(h.pending).toHaveLength(1)
    expect(h.events.at(-1)).toMatchObject({ type: 'failed' })
  })

  it('a render past the deadline marks the page slow, restarts the worker, then continues', async () => {
    const h = harness(1000)
    h.scheduler.setWanted('d', [job(7, 0), job(8, 1)])
    h.advance(999)
    expect(h.restarts).toEqual([])
    h.advance(1)
    expect(h.restarts).toEqual(['d'])
    expect(h.scheduler.isSlow('d', 7)).toBe(true)
    expect(h.events.map((e) => e.type)).toEqual(['slow'])
    // Nothing new is sent while the worker restarts.
    expect(h.pending).toHaveLength(1)
    h.finishRestart()
    await h.flush()
    expect(h.events.map((e) => e.type)).toEqual(['slow', 'restarted'])
    expect(h.pending.map((p) => p.key.page)).toEqual([7, 8])

    // The stuck render's late result is ignored and its bitmap freed.
    const late = h.ok()
    h.pending[0]?.resolve(late)
    await h.flush()
    expect(late.value.closed).toBe(true)
    expect(h.cache.has(key(7))).toBe(false)
  })

  it('with unsaved edits, a stuck render keeps going instead of restarting the worker', async () => {
    const h = harness(1000, () => false)
    h.scheduler.setWanted('d', [job(7, 0), job(8, 1)])
    h.advance(5000)
    expect(h.restarts).toEqual([])
    expect(h.events.map((e) => e.type)).toEqual(['slow-waiting'])
    expect(h.scheduler.isSlow('d', 7)).toBe(false)
    expect(h.pending).toHaveLength(1)
    h.pending[0]?.resolve(h.ok())
    await h.flush()
    expect(h.cache.has(key(7))).toBe(true)
    expect(h.pending.map((p) => p.key.page)).toEqual([7, 8])
  })

  it('"render anyway" renders a slow page without a deadline', async () => {
    const h = harness(1000)
    h.scheduler.setWanted('d', [job(7, 0)])
    h.advance(1000)
    h.finishRestart()
    await h.flush()
    expect(h.pending).toHaveLength(1)
    h.scheduler.allowSlowPage('d', 7)
    expect(h.pending).toHaveLength(2)
    h.advance(60_000)
    expect(h.restarts).toEqual(['d'])
    h.pending[1]?.resolve(h.ok())
    await h.flush()
    expect(h.cache.has(key(7))).toBe(true)
    expect(h.scheduler.isSlow('d', 7)).toBe(false)
  })

  it('documents are independent', () => {
    const h = harness()
    h.scheduler.setWanted('a', [{ ...job(0, 0), docId: 'a' }])
    h.scheduler.setWanted('b', [{ ...job(0, 0), docId: 'b' }])
    expect(h.pending.map((p) => p.key.docId)).toEqual(['a', 'b'])
  })

  it('forgetDoc ignores the in-flight result', async () => {
    const h = harness()
    h.scheduler.setWanted('d', [job(0, 0), job(1, 1)])
    h.scheduler.forgetDoc('d')
    const r = h.ok()
    h.pending[0]?.resolve(r)
    await h.flush()
    expect(r.value.closed).toBe(true)
    expect(h.pending).toHaveLength(1)
  })
})

describe('RenderScheduler clients', () => {
  it('merges wants from several clients by priority without one clobbering the other', async () => {
    const h = harness()
    h.scheduler.setWanted('d', [job(5, 1)], 'main')
    h.scheduler.setWanted('d', [job(0, 2.5, 0.2), job(1, 2.5, 0.2)], 'thumbs')
    h.scheduler.setWanted('d', [job(6, 0)], 'main') // the page view moved on
    // In flight: page 5 (sent first). Next: main's page 6, then the thumbnails.
    h.pending[0]?.resolve(h.ok())
    await h.flush()
    h.pending[1]?.resolve(h.ok())
    await h.flush()
    h.pending[2]?.resolve(h.ok())
    await h.flush()
    expect(h.pending.map((p) => [p.key.page, p.key.scale])).toEqual([
      [5, 1],
      [6, 1],
      [0, 0.2],
      [1, 0.2]
    ])
  })
})

describe('page operations (M5)', () => {
  it('RenderCache.remap moves current renders to their new page numbers and drops the rest', () => {
    const cache = new RenderCache<FakeBitmap>(1e9)
    const bms = [0, 1, 2, 3].map(() => new FakeBitmap(10, 10))
    bms.forEach((b, i) => {
      cache.set(key(i, 1, { version: 2 }), b)
    })
    const tile = new FakeBitmap(5, 5)
    cache.set(key(3, 2, { version: 2, tile: [0, 0, 5, 5] }), tile)
    const other = new FakeBitmap(10, 10)
    cache.set({ ...key(0), docId: 'other' }, other)
    // Page 2 deleted, a new page inserted at 2, page 3 moved to the front.
    cache.remap('d', [3, 0, -1, 1], 7, () => 2)
    expect(cache.get(key(0, 1, { version: 7 }))).toBe(bms[3])
    expect(cache.get(key(1, 1, { version: 7 }))).toBe(bms[0])
    expect(cache.get(key(3, 1, { version: 7 }))).toBe(bms[1])
    expect(cache.get(key(0, 2, { version: 7, tile: [0, 0, 5, 5] }))).toBe(tile)
    expect(cache.has(key(2, 1, { version: 7 }))).toBe(false)
    expect(bms[2]?.closed).toBe(true)
    expect(cache.get({ ...key(0), docId: 'other' })).toBe(other)
    expect(cache.count((k) => k.docId === 'd' && k.version !== 7)).toBe(0)
  })

  it('RenderCache.remap drops renders of an older content version', () => {
    const cache = new RenderCache<FakeBitmap>(1e9)
    const stale = new FakeBitmap(10, 10)
    cache.set(key(0, 1, { version: 1 }), stale)
    cache.set(key(1, 1, { version: 3 }), new FakeBitmap(10, 10))
    // Page 0's content is at version 2 by now; its version-1 render is out of date.
    cache.remap('d', [1, 0], 4, (p) => (p === 0 ? 2 : 3))
    expect(stale.closed).toBe(true)
    expect(cache.has(key(0, 1, { version: 4 }))).toBe(true)
  })

  it('RenderScheduler.pagesMoved drops the in-flight result and renders what is wanted now', async () => {
    const h = harness()
    h.scheduler.setWanted('d', [job(0, 0)])
    h.scheduler.pagesMoved('d')
    expect(h.pending).toHaveLength(2)
    const late = h.ok()
    h.pending[0]?.resolve(late)
    await h.flush()
    expect(late.value.closed).toBe(true)
    expect(h.cache.has(key(0))).toBe(false)
  })
})
