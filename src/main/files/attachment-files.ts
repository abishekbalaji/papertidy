import { execFile } from 'node:child_process'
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
 * temporary folder, removed when PaperTidy quits.
 */
class AttachmentTemp {
  private dir: string | null = null

  async write(name: string, bytes: Uint8Array): Promise<string> {
    this.dir ??= mkdtempSync(join(tmpdir(), 'papertidy-attachments-'))
    // A folder per file, so two attachments with one name don't collide.
    const folder = await fsp.mkdtemp(join(this.dir, 'f-'))
    const path = join(folder, name)
    await fsp.writeFile(path, bytes)
    await markDownloaded(path)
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

/**
 * Marks a file as come from elsewhere, as a browser marks a download
 * (security check, 2026-11), so the system and the app that opens it treat
 * it with the same care: Windows' Mark of the Web (a Zone.Identifier
 * stream, Internet zone: SmartScreen and Office's protected view and
 * macro blocking apply) and macOS's quarantine attribute (Gatekeeper).
 * Linux has no such mark. A file system that can't hold the mark (FAT)
 * leaves the file as it is.
 */
export async function markDownloaded(
  path: string,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  try {
    if (platform === 'win32') {
      await fsp.writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n')
    } else if (platform === 'darwin') {
      // flags;time (hex seconds);agent;event id: as a download PaperTidy made.
      const value = `0083;${Math.floor(Date.now() / 1000).toString(16)};PaperTidy;`
      await new Promise<void>((resolve) => {
        execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, path], { timeout: 5_000 }, () => {
          resolve()
        })
      })
    }
  } catch {
    // Not every file system can hold the mark.
  }
}
