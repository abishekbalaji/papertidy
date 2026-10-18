import { promises as fsp } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { RecentFile } from '@shared/ipc'
import { writeFileAtomic } from './atomic-write'

/** Paths compare case-insensitively on Windows and macOS (default filesystems). */
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const na = resolve(a)
  const nb = resolve(b)
  return platform === 'linux' ? na === nb : na.toLowerCase() === nb.toLowerCase()
}

/** Moves `path` to the front, dropping duplicates and trimming to `limit`. */
export function pushRecent(
  list: readonly RecentFile[],
  path: string,
  limit: number,
  now: number,
  platform: NodeJS.Platform = process.platform
): RecentFile[] {
  const entry: RecentFile = { path: resolve(path), name: basename(path), openedAt: now }
  return [entry, ...list.filter((r) => !samePath(r.path, path, platform))].slice(0, limit)
}

function isRecentFile(v: unknown): v is RecentFile {
  if (v === null || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return typeof r['path'] === 'string' && typeof r['name'] === 'string' && typeof r['openedAt'] === 'number'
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

  async clear(): Promise<void> {
    this.list = []
    await this.persist()
  }

  private async persist(): Promise<void> {
    await writeFileAtomic(this.file, Buffer.from(JSON.stringify(this.list, null, 2)), { keepBackup: false })
  }
}
