import { mkdtempSync, promises as fsp, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

/**
 * A file name safe to write on any OS (M16): no folders, no characters
 * Windows refuses, no control characters, not a reserved device name.
 */
export function safeFileName(name: string): string {
  const base = basename(name.replace(/\\/g, '/'))
  let s = base
    // eslint-disable-next-line no-control-regex -- control characters are what's removed
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`
  s = Array.from(s).slice(0, 200).join('')
  return s || 'attachment'
}

/**
 * Attachments opened with their default app are written to a private
 * temporary folder, removed when Folio quits.
 */
class AttachmentTemp {
  private dir: string | null = null

  async write(name: string, bytes: Uint8Array): Promise<string> {
    this.dir ??= mkdtempSync(join(tmpdir(), 'folio-attachments-'))
    // A folder per file, so two attachments with one name don't collide.
    const folder = await fsp.mkdtemp(join(this.dir, 'f-'))
    const path = join(folder, name)
    await fsp.writeFile(path, bytes)
    return path
  }

  clean(): void {
    if (!this.dir) return
    try {
      rmSync(this.dir, { recursive: true, force: true })
    } catch {
      // A file still open in another app: the system's temp cleanup will get it.
    }
    this.dir = null
  }
}

export const attachmentTemp = new AttachmentTemp()
