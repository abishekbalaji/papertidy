import { promises as fsp } from 'node:fs'
import { pdfsIn } from './batch-files'

interface Stamp {
  readonly size: number
  readonly mtimeMs: number
}

type ListFn = (dir: string) => Promise<string[]>
type StatFn = (path: string) => Promise<Stamp | null>

const realList: ListFn = (dir) => pdfsIn(dir, false)
const realStat: StatFn = (path) =>
  fsp.stat(path).then(
    (s) => (s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null),
    () => null
  )

const key = (path: string, s: Stamp): string => `${path}\0${s.size}\0${s.mtimeMs}`

/**
 * A watched folder (M18, D-041): `poll()` runs every 3 s and reports each PDF
 * once it has stopped changing (the same size and time on two polls in a
 * row, so a file still being copied waits). A file is reported once per
 * size and time: the same file again only if it is replaced. Files already
 * there when watching starts are left alone unless `includeExisting`.
 * Only the folder itself, not its subfolders.
 */
export class FolderWatch {
  private readonly last = new Map<string, Stamp>()
  private readonly reported = new Set<string>()
  private first = true
  private polling = false

  constructor(
    readonly dir: string,
    private readonly onReady: (path: string) => void,
    private readonly includeExisting: boolean,
    private readonly list: ListFn = realList,
    private readonly stat: StatFn = realStat
  ) {}

  async poll(): Promise<void> {
    if (this.polling) return
    this.polling = true
    try {
      const paths = await this.list(this.dir)
      const seen = new Set<string>()
      for (const p of paths) {
        const s = await this.stat(p)
        if (!s) continue
        seen.add(p)
        const k = key(p, s)
        if (this.first && !this.includeExisting) {
          this.reported.add(k)
        } else {
          const prev = this.last.get(p)
          const steady = prev !== undefined && prev.size === s.size && prev.mtimeMs === s.mtimeMs
          if (steady && s.size > 0 && !this.reported.has(k)) {
            this.reported.add(k)
            this.onReady(p)
          }
        }
        this.last.set(p, s)
      }
      for (const p of [...this.last.keys()]) if (!seen.has(p)) this.last.delete(p)
      this.first = false
    } finally {
      this.polling = false
    }
  }
}
