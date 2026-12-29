import { promises as fsp } from 'node:fs'

export type ExternalChange = 'modified' | 'deleted'

interface Stamp {
  readonly mtimeMs: number
  readonly size: number
}

type StatFn = (path: string) => Promise<Stamp | null>

const realStat: StatFn = (path) =>
  fsp.stat(path).then(
    (s) => ({ mtimeMs: s.mtimeMs, size: s.size }),
    () => null
  )

const same = (a: Stamp | null, b: Stamp | null): boolean =>
  a === b || (a !== null && b !== null && a.mtimeMs === b.mtimeMs && a.size === b.size)

/**
 * Notices when another program changes or deletes an open file (M3).
 * `check()` runs every few seconds and when the window gains focus. PaperTidy's
 * own saves don't count: `writing()` wraps them and records the result.
 * Each change is reported once.
 */
export class FileWatcher {
  private readonly known = new Map<string, Stamp | null>()
  private readonly busy = new Set<string>()
  private checking = false

  constructor(
    private readonly onChange: (path: string, change: ExternalChange) => void,
    private readonly stat: StatFn = realStat
  ) {}

  /** The set of open files changed; new ones start from what's on disk now. */
  async watch(paths: readonly string[]): Promise<void> {
    const wanted = new Set(paths)
    for (const p of [...this.known.keys()]) if (!wanted.has(p)) this.known.delete(p)
    for (const p of wanted) if (!this.known.has(p)) this.known.set(p, await this.stat(p))
  }

  /** Runs one of PaperTidy's own writes to `path`; the file's new state is then the known one. */
  async writing<T>(path: string, write: () => Promise<T>): Promise<T> {
    this.busy.add(path)
    try {
      return await write()
    } finally {
      if (this.known.has(path)) this.known.set(path, await this.stat(path))
      this.busy.delete(path)
    }
  }

  async check(): Promise<void> {
    if (this.checking) return
    this.checking = true
    try {
      for (const [path, before] of [...this.known]) {
        if (this.busy.has(path)) continue
        const now = await this.stat(path)
        // Closed or written by PaperTidy meanwhile.
        if (!this.known.has(path) || this.busy.has(path) || same(before, now)) continue
        if (this.known.get(path) !== before) continue
        this.known.set(path, now)
        // Deleted, or back (after a delete, or replaced in one go): tell the renderer.
        this.onChange(path, now === null ? 'deleted' : 'modified')
      }
    } finally {
      this.checking = false
    }
  }
}
