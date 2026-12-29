import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { join, resolve } from 'node:path'
import { writeFileAtomic } from '../files/atomic-write'

/** Largest thumbnail kept (a 200 px page 1 as PNG is far smaller). */
export const MAX_THUMBNAIL_BYTES = 300_000

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const isPng = (b: Uint8Array): boolean => PNG.every((v, i) => b[i] === v)

/**
 * The welcome screen's thumbnails (M19, D-042): page 1 of each recent file
 * as a small PNG in `userData/thumbnails/`, named by a hash of its path.
 * Local only; removed with the file's recent entry.
 */
export class ThumbnailStore {
  constructor(
    private readonly dir: string,
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  private fileFor(path: string): string {
    const p = resolve(path)
    const key = this.platform === 'linux' ? p : p.toLowerCase()
    return join(this.dir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.png`)
  }

  /** False when the bytes aren't a small PNG. */
  async save(path: string, png: Uint8Array): Promise<boolean> {
    if (png.byteLength > MAX_THUMBNAIL_BYTES || !isPng(png)) return false
    await fsp.mkdir(this.dir, { recursive: true })
    await writeFileAtomic(this.fileFor(path), png, { keepBackup: false })
    return true
  }

  async read(path: string): Promise<Uint8Array | null> {
    try {
      const b = new Uint8Array(await fsp.readFile(this.fileFor(path)))
      return isPng(b) ? b : null
    } catch {
      return null
    }
  }

  /**
   * Forgets a file's thumbnail. PaperTidy does this whenever it saves over the
   * file, so a page that was redacted or protected since never lingers here.
   */
  async remove(path: string): Promise<void> {
    await fsp.rm(this.fileFor(path), { force: true })
  }

  /** Removes every thumbnail but those of `keep`. */
  async prune(keep: readonly string[]): Promise<void> {
    const wanted = new Set(keep.map((p) => this.fileFor(p)))
    let names: string[]
    try {
      names = await fsp.readdir(this.dir)
    } catch {
      return
    }
    await Promise.all(
      names
        .map((n) => join(this.dir, n))
        .filter((f) => f.endsWith('.png') && !wanted.has(f))
        .map((f) => fsp.rm(f, { force: true }))
    )
  }
}
