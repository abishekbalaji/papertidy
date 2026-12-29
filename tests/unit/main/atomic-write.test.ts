import { mkdtempSync, promises as fsp, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { writeFileAtomic, type AtomicFs } from '../../../src/main/files/atomic-write'
import { describeSaveError } from '../../../src/main/files/save-errors'

let dir: string
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'papertidy-atomic-'))
})

const realOps: AtomicFs = {
  open: (p, f, m) => fsp.open(p, f, m),
  rename: (a, b) => fsp.rename(a, b),
  copyFile: (a, b) => fsp.copyFile(a, b),
  rm: (p, o) => fsp.rm(p, o),
  stat: (p) => fsp.stat(p),
  chmod: (p, m) => fsp.chmod(p, m)
}

describe('writeFileAtomic', () => {
  it('creates a new file without a backup', async () => {
    const target = join(dir, 'new.pdf')
    const res = await writeFileAtomic(target, bytes('hello'), { keepBackup: true })
    expect(readFileSync(target, 'utf8')).toBe('hello')
    expect(res.backupPath).toBeNull()
    expect(readdirSync(dir)).toEqual(['new.pdf'])
  })

  it('replaces an existing file and keeps <file>.bak', async () => {
    const target = join(dir, 'doc.pdf')
    writeFileSync(target, 'v1')
    const res = await writeFileAtomic(target, bytes('v2'), { keepBackup: true })
    expect(readFileSync(target, 'utf8')).toBe('v2')
    expect(res.backupPath).toBe(`${target}.bak`)
    expect(readFileSync(`${target}.bak`, 'utf8')).toBe('v1')
    expect(readdirSync(dir).sort()).toEqual(['doc.pdf', 'doc.pdf.bak'])
  })

  it('does not write a backup when disabled', async () => {
    const target = join(dir, 'doc.pdf')
    writeFileSync(target, 'v1')
    await writeFileAtomic(target, bytes('v2'), { keepBackup: false })
    expect(readdirSync(dir)).toEqual(['doc.pdf'])
  })

  it('leaves the original untouched and cleans up if writing fails midway', async () => {
    const target = join(dir, 'doc.pdf')
    writeFileSync(target, 'original')
    const failingWrite: AtomicFs = {
      ...realOps,
      open: async (p, f, m) => {
        const fh = await fsp.open(p, f, m)
        return new Proxy(fh, {
          get(t, prop, recv) {
            if (prop === 'writeFile') {
              return async (data: Uint8Array) => {
                await t.writeFile(data.subarray(0, 2)) // partial data hits the disk
                throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
              }
            }
            const v: unknown = Reflect.get(t, prop, recv)
            return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v
          }
        })
      }
    }
    await expect(
      writeFileAtomic(target, bytes('new content'), { keepBackup: true }, failingWrite)
    ).rejects.toThrow('disk full')
    expect(readFileSync(target, 'utf8')).toBe('original')
    expect(readdirSync(dir)).toEqual(['doc.pdf'])
  })

  it('leaves the original untouched if the rename fails', async () => {
    const target = join(dir, 'doc.pdf')
    writeFileSync(target, 'original')
    const failingRename: AtomicFs = {
      ...realOps,
      rename: () => Promise.reject(Object.assign(new Error('locked'), { code: 'EBUSY' }))
    }
    await expect(writeFileAtomic(target, bytes('new'), { keepBackup: false }, failingRename)).rejects.toThrow(
      'locked'
    )
    expect(readFileSync(target, 'utf8')).toBe('original')
    expect(readdirSync(dir)).toEqual(['doc.pdf'])
  })

  it('retries a briefly locked rename (Windows)', async () => {
    const target = join(dir, 'doc.pdf')
    writeFileSync(target, 'original')
    let attempts = 0
    const flaky: AtomicFs = {
      ...realOps,
      rename: (a, b) => {
        attempts++
        if (attempts < 3) return Promise.reject(Object.assign(new Error('busy'), { code: 'EPERM' }))
        return fsp.rename(a, b)
      }
    }
    await writeFileAtomic(target, bytes('new'), { keepBackup: false }, flaky)
    expect(attempts).toBe(3)
    expect(readFileSync(target, 'utf8')).toBe('new')
  })
})

describe('describeSaveError', () => {
  it.each([
    ['EBUSY', 'LOCKED'],
    ['EPERM', 'LOCKED'],
    ['EACCES', 'NO_PERMISSION'],
    ['ENOSPC', 'NO_SPACE'],
    ['EIO', 'IO_ERROR']
  ])('%s → %s', (errno, code) => {
    expect(describeSaveError(Object.assign(new Error('x'), { code: errno })).code).toBe(code)
  })
})
