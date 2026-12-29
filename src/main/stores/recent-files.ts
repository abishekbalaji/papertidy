import { promises as fsp } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { RecentFile } from '@shared/ipc'
import { writeFileAtomic } from '../files/atomic-write'

/** Paths compare case-insensitively on Windows and macOS (default filesystems). */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const na = resolve(a)
  const nb = resolve(b)
  return platform === 'linux' ? na === nb : na.toLowerCase() === nb.toLowerCase()
}

/**
 * Moves `path` to the front, dropping duplicates and trimming to `limit`.
 * Pinned files (M19) keep their pin and their place, and don't count
 * toward the limit.
 */
export function pushRecent(
  list: readonly RecentFile[],
  path: string,
  limit: number,
  now: number,
  platform: NodeJS.Platform = process.platform
): RecentFile[] {
  const was = list.find((r) => samePath(r.path, path, platform))
  const entry: RecentFile = {
    path: resolve(path),
    name: basename(path),
    openedAt: now,
    ...(was?.pinned ? { pinned: true } : {})
  }
  const rest = list.filter((r) => !samePath(r.path, path, platform))
  const pinned = rest.filter((r) => r.pinned)
  const unpinned = rest.filter((r) => !r.pinned)
  if (entry.pinned) return list.map((r) => (r === was ? entry : r)).filter(withinLimit(limit))
  return [...pinned, entry, ...unpinned].filter(withinLimit(limit))
}

const withinLimit = (limit: number) => {
  let unpinned = 0
  return (r: RecentFile): boolean => r.pinned === true || ++unpinned <= limit
}

/** Pins or unpins `path` (a pin goes after the other pins). */
export function pinRecent(
  list: readonly RecentFile[],
  path: string,
  pinned: boolean,
  platform: NodeJS.Platform = process.platform
): RecentFile[] {
  const entry = list.find((r) => samePath(r.path, path, platform))
  if (!entry) return [...list]
  const rest = list.filter((r) => r !== entry)
  const plain: RecentFile = { path: entry.path, name: entry.name, openedAt: entry.openedAt }
  const next: RecentFile = pinned ? { ...plain, pinned: true } : plain
  const pins = rest.filter((r) => r.pinned)
  // An unpinned file goes back among the others by when it was opened.
  const others = [...rest.filter((r) => !r.pinned), ...(pinned ? [] : [next])].sort(
    (a, b) => b.openedAt - a.openedAt
  )
  return pinned ? [...pins, next, ...others] : [...pins, ...others]
}

function isRecentFile(v: unknown): v is RecentFile {
  if (v === null || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return (
    typeof r['path'] === 'string' &&
    typeof r['name'] === 'string' &&
    typeof r['openedAt'] === 'number' &&
    (r['pinned'] === undefined || typeof r['pinned'] === 'boolean')
  )
}

/** Recent files as JSON in `userData/recent.json`. */
export class RecentFilesStore {
  private list: RecentFile[] = []
  private readonly file: string

  constructor(userDataDir: string) {
    this.file = join(userDataDir, 'recent.json')
  }

  async load(): Promise<RecentFile[]> {
    try {
      const parsed: unknown = JSON.parse(await fsp.readFile(this.file, 'utf8'))
      this.list = Array.isArray(parsed) ? parsed.filter(isRecentFile) : []
    } catch {
      this.list = []
    }
    return this.list
  }

  get(): RecentFile[] {
    return this.list
  }

  has(path: string): boolean {
    return this.list.some((r) => samePath(r.path, path))
  }

  async add(path: string, limit: number): Promise<void> {
    this.list = pushRecent(this.list, path, limit, Date.now())
    await this.persist()
  }

  /** Clear Recent: pinned files stay (M19). */
  async clear(): Promise<void> {
    this.list = this.list.filter((r) => r.pinned)
    await this.persist()
  }

  async pin(path: string, pinned: boolean): Promise<RecentFile[]> {
    this.list = pinRecent(this.list, path, pinned)
    await this.persist()
    return this.list
  }

  async remove(path: string): Promise<RecentFile[]> {
    this.list = this.list.filter((r) => !samePath(r.path, path))
    await this.persist()
    return this.list
  }

  private async persist(): Promise<void> {
    await writeFileAtomic(this.file, Buffer.from(JSON.stringify(this.list, null, 2)), { keepBackup: false })
  }
}
