import type { PixelRect, ViewRotation } from '@shared/engine-types'

/** Something we can cache and must free: an ImageBitmap in the app, a fake in tests. */
export interface Bitmap {
  readonly width: number
  readonly height: number
  close(): void
}

export interface RenderKey {
  readonly docId: string
  readonly version: number
  readonly page: number
  readonly scale: number
  readonly rotation: ViewRotation
  /** Absent for a whole-page render. */
  readonly tile?: PixelRect
}

/** Scales are rounded so 1.3333333 and 1.3333334 share an entry. */
export function keyString(k: RenderKey): string {
  const tile = k.tile ? k.tile.join(',') : 'full'
  return `${k.docId}|${k.version}|${k.page}|${k.rotation}|${k.scale.toFixed(4)}|${tile}`
}

function pageString(k: Pick<RenderKey, 'docId' | 'version' | 'page' | 'rotation'>): string {
  return `${k.docId}|${k.version}|${k.page}|${k.rotation}`
}

interface Entry<B extends Bitmap> {
  readonly key: RenderKey
  readonly bitmap: B
  readonly bytes: number
}

/**
 * LRU cache of rendered bitmaps with a byte budget (RGBA: 4 bytes/pixel).
 * Evicted bitmaps are closed, which frees their memory immediately.
 */
export class RenderCache<B extends Bitmap = Bitmap> {
  // Map iteration order is insertion order: re-inserting on access makes it an LRU.
  private readonly entries = new Map<string, Entry<B>>()
  private totalBytes = 0

  constructor(private budgetBytes: number) {}

  get(key: RenderKey): B | undefined {
    const k = keyString(key)
    const e = this.entries.get(k)
    if (!e) return undefined
    this.entries.delete(k)
    this.entries.set(k, e)
    return e.bitmap
  }

  has(key: RenderKey): boolean {
    return this.entries.has(keyString(key))
  }

  set(key: RenderKey, bitmap: B): void {
    const k = keyString(key)
    const old = this.entries.get(k)
    if (old) this.remove(k, old)
    // A newer version of the page is in: its older renders are no use any more.
    for (const [ok, e] of [...this.entries]) {
      if (e.key.docId === key.docId && e.key.page === key.page && e.key.version < key.version)
        this.remove(ok, e)
    }
    const bytes = bitmap.width * bitmap.height * 4
    this.entries.set(k, { key, bitmap, bytes })
    this.totalBytes += bytes
    this.evict(k)
  }

  /**
   * The best whole-page bitmap of a page at any scale, for showing something
   * (stretched) while the sharp render is on its way. Prefers the largest
   * scale not above `maxScale`, else the smallest above it.
   */
  bestFor(
    page: Pick<RenderKey, 'docId' | 'version' | 'page' | 'rotation'>,
    maxScale: number
  ): { bitmap: B; scale: number } | undefined {
    const p = pageString(page)
    let below: Entry<B> | undefined
    let above: Entry<B> | undefined
    for (const e of this.entries.values()) {
      if (e.key.tile || pageString(e.key) !== p) continue
      if (e.key.scale <= maxScale + 1e-6) {
        if (!below || e.key.scale > below.key.scale) below = e
      } else if (!above || e.key.scale < above.key.scale) {
        above = e
      }
    }
    const best = below ?? above
    return best ? { bitmap: best.bitmap, scale: best.key.scale } : undefined
  }

  /**
   * The newest whole-page bitmap of an older version of the page, if its
   * shape still matches (`aspect` = width / height, within 2 %). Shown right
   * after an edit until the new version renders, so the page doesn't flash.
   */
  staleFor(
    page: Pick<RenderKey, 'docId' | 'version' | 'page' | 'rotation'>,
    aspect: number
  ): { bitmap: B; scale: number } | undefined {
    let best: Entry<B> | undefined
    for (const e of this.entries.values()) {
      const k = e.key
      if (k.tile || k.docId !== page.docId || k.page !== page.page || k.rotation !== page.rotation) continue
      if (k.version >= page.version) continue
      if (Math.abs(e.bitmap.width / e.bitmap.height - aspect) > aspect * 0.02) continue
      if (
        !best ||
        k.version > best.key.version ||
        (k.version === best.key.version && k.scale > best.key.scale)
      )
        best = e
    }
    return best ? { bitmap: best.bitmap, scale: best.key.scale } : undefined
  }

  /**
   * Pages were added, removed or moved (M5; `order` as in shared/page-order).
   * Current renders move to their page's new number under the new
   * `version`, so nothing is rendered again; the rest of the document's
   * entries are dropped. `currentVersion` gives each old page's content version.
   */
  remap(
    docId: string,
    order: readonly number[],
    version: number,
    currentVersion: (page: number) => number
  ): void {
    const to = new Map<number, number>()
    order.forEach((old, i) => {
      if (old >= 0 && !to.has(old)) to.set(old, i)
    })
    const moved: Entry<B>[] = []
    for (const [k, e] of [...this.entries]) {
      if (e.key.docId !== docId) continue
      const page = to.get(e.key.page)
      if (page === undefined || e.key.version !== currentVersion(e.key.page)) {
        this.remove(k, e)
        continue
      }
      this.entries.delete(k)
      moved.push({ ...e, key: { ...e.key, page, version } })
    }
    for (const e of moved) this.entries.set(keyString(e.key), e)
  }

  /** Drops everything for a document (closed, reloaded or new version). */
  deleteDoc(docId: string, keepVersion?: number): void {
    for (const [k, e] of [...this.entries]) {
      if (e.key.docId === docId && e.key.version !== keepVersion) this.remove(k, e)
    }
  }

  setBudget(bytes: number): void {
    this.budgetBytes = bytes
    this.evict()
  }

  count(pred: (key: RenderKey) => boolean): number {
    let n = 0
    for (const e of this.entries.values()) if (pred(e.key)) n++
    return n
  }

  stats(): { entries: number; bytes: number; budget: number } {
    return { entries: this.entries.size, bytes: this.totalBytes, budget: this.budgetBytes }
  }

  clear(): void {
    for (const [k, e] of [...this.entries]) this.remove(k, e)
  }

  private evict(keep?: string): void {
    for (const [k, e] of this.entries) {
      if (this.totalBytes <= this.budgetBytes) break
      // Never evict what was just inserted, even if it alone exceeds the budget.
      if (k === keep) continue
      this.remove(k, e)
    }
  }

  private remove(k: string, e: Entry<B>): void {
    this.entries.delete(k)
    this.totalBytes -= e.bytes
    e.bitmap.close()
  }
}
