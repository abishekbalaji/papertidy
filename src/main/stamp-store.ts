import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { basename, extname, join } from 'node:path'

export interface StampEntry {
  readonly id: string
  /** Shown in the picker: the file name it was added from. */
  readonly name: string
  readonly type: 'png' | 'jpeg'
}

/** Images over this size aren't taken (a stamp is a small picture). */
export const MAX_STAMP_BYTES = 20 * 1024 * 1024

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff]

/** PNG or JPEG by content, not by extension; null for anything else. */
export function imageType(bytes: Uint8Array): 'png' | 'jpeg' | null {
  const starts = (sig: readonly number[]): boolean => sig.every((b, i) => bytes[i] === b)
  return starts(PNG) ? 'png' : starts(JPEG) ? 'jpeg' : null
}

const ID = /^[0-9a-f-]{36}$/

/**
 * Custom image stamps (M4): copies of images the user added, kept in
 * `userData/stamps` so they're there next time, whatever happens to the
 * original files. The renderer refers to them only by id.
 */
export class StampStore {
  constructor(private readonly dir: string) {}

  async list(): Promise<StampEntry[]> {
    const names = await fsp.readdir(this.dir).catch(() => [] as string[])
    const out: StampEntry[] = []
    for (const file of names) {
      const ext = extname(file)
      const id = basename(file, ext)
      if (!ID.test(id) || (ext !== '.png' && ext !== '.jpg')) continue
      const meta = await fsp.readFile(join(this.dir, `${id}.json`), 'utf8').catch(() => '{}')
      let name = 'Stamp'
      try {
        const parsed = JSON.parse(meta) as { name?: unknown }
        if (typeof parsed.name === 'string') name = parsed.name
      } catch {
        // A missing or damaged name: the default does.
      }
      out.push({ id, name, type: ext === '.png' ? 'png' : 'jpeg' })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  /** Adds an image; refuses non-images and huge files. */
  async add(bytes: Uint8Array, fileName: string): Promise<StampEntry> {
    if (bytes.byteLength > MAX_STAMP_BYTES)
      throw new Error('That image is too large for a stamp (over 20 MB).')
    const type = imageType(bytes)
    if (!type) throw new Error('Only PNG and JPEG images can be stamps.')
    await fsp.mkdir(this.dir, { recursive: true })
    const id = randomUUID()
    const name = basename(fileName, extname(fileName)).slice(0, 80) || 'Stamp'
    await fsp.writeFile(join(this.dir, `${id}.${type === 'png' ? 'png' : 'jpg'}`), bytes, { flag: 'wx' })
    await fsp.writeFile(join(this.dir, `${id}.json`), JSON.stringify({ name }))
    return { id, name, type }
  }

  async read(id: string): Promise<Buffer<ArrayBuffer>> {
    if (!ID.test(id)) throw new Error('Unknown stamp')
    for (const ext of ['.png', '.jpg']) {
      const b = await fsp.readFile(join(this.dir, id + ext)).catch(() => null)
      if (b) return b
    }
    throw new Error('Unknown stamp')
  }

  async remove(id: string): Promise<void> {
    if (!ID.test(id)) return
    for (const ext of ['.png', '.jpg', '.json']) await fsp.rm(join(this.dir, id + ext), { force: true })
  }
}
