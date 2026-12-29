import { randomBytes } from 'node:crypto'
import { constants, promises as fsp } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** The fs operations atomic writes need; injectable so tests can simulate failures. */
export interface AtomicFs {
  open(path: string, flags: string, mode?: number): Promise<fsp.FileHandle>
  rename(from: string, to: string): Promise<void>
  copyFile(from: string, to: string, mode?: number): Promise<void>
  rm(path: string, opts: { force: boolean }): Promise<void>
  stat(path: string): Promise<{ mode: number }>
  chmod(path: string, mode: number): Promise<void>
}

const realFs: AtomicFs = {
  open: (p, f, m) => fsp.open(p, f, m),
  rename: (a, b) => fsp.rename(a, b),
  copyFile: (a, b, m) => fsp.copyFile(a, b, m),
  rm: (p, o) => fsp.rm(p, o),
  stat: (p) => fsp.stat(p),
  chmod: (p, m) => fsp.chmod(p, m)
}

export interface AtomicWriteOptions {
  /** Copy the existing file to `<target>.bak` before replacing it. */
  readonly keepBackup: boolean
}

export interface AtomicWriteResult {
  readonly backupPath: string | null
}

/**
 * Rule 1: write a temp file in the same folder → flush to disk → rename over
 * the target. If anything fails before the rename, the target is untouched and
 * the temp file is removed.
 */
export async function writeFileAtomic(
  target: string,
  bytes: Uint8Array,
  options: AtomicWriteOptions,
  fs: AtomicFs = realFs
): Promise<AtomicWriteResult> {
  const dir = dirname(target)
  const temp = join(dir, `.${basename(target)}.${randomBytes(6).toString('hex')}.papertidy-tmp`)

  const existingMode = await fs.stat(target).then(
    (s) => s.mode,
    () => null
  )

  let renamed = false
  try {
    const fh = await fs.open(temp, 'wx', existingMode ?? 0o644)
    try {
      await fh.writeFile(bytes)
      await fh.sync()
    } finally {
      await fh.close()
    }
    if (existingMode !== null && process.platform !== 'win32') await fs.chmod(temp, existingMode)

    let backupPath: string | null = null
    if (options.keepBackup && existingMode !== null) {
      backupPath = `${target}.bak`
      await fs.copyFile(target, backupPath)
    }

    await renameWithRetry(fs, temp, target)
    renamed = true
    await syncDir(dir)
    return { backupPath }
  } finally {
    if (!renamed) await fs.rm(temp, { force: true }).catch(() => undefined)
  }
}

/**
 * Windows refuses to replace a file another process holds open (EPERM/EBUSY),
 * often briefly (antivirus, indexer). Retry a few times before giving up.
 */
async function renameWithRetry(fs: AtomicFs, from: string, to: string): Promise<void> {
  const delays = [50, 100, 250, 500]
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      const delay = delays[attempt]
      if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && delay !== undefined) {
        await new Promise((r) => setTimeout(r, delay))
        continue
      }
      throw err
    }
  }
}

/** Persist the rename itself (POSIX). Windows has no directory fsync. */
async function syncDir(dir: string): Promise<void> {
  if (process.platform === 'win32') return
  const fh = await fsp.open(dir, constants.O_RDONLY).catch(() => null)
  if (!fh) return
  try {
    await fh.sync()
  } catch {
    // Some filesystems don't support directory fsync; the rename already happened.
  } finally {
    await fh.close()
  }
}
