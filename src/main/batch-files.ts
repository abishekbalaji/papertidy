import { promises as fsp } from 'node:fs'
import { extname, join } from 'node:path'

/** At most this many PDFs from one folder (a batch, or a watch folder's first look). */
export const MAX_FOLDER_FILES = 10_000

/** The PDFs in a folder (M18), sorted by name; its subfolders too when `recursive`. */
export async function pdfsIn(dir: string, recursive: boolean): Promise<string[]> {
  const out: string[] = []
  const walk = async (d: string, depth: number): Promise<void> => {
    let entries
    try {
      entries = await fsp.readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    for (const e of entries) {
      if (out.length >= MAX_FOLDER_FILES) return
      const p = join(d, e.name)
      if (e.isDirectory() && recursive && depth < 20) await walk(p, depth + 1)
      else if (e.isFile() && extname(e.name).toLowerCase() === '.pdf') out.push(p)
    }
  }
  await walk(dir, 0)
  return out
}
