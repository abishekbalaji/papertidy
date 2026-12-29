import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RecentFile } from '../../../src/shared/ipc'
import { pinRecent, pushRecent } from '../../../src/main/stores/recent-files'
import { MAX_THUMBNAIL_BYTES, ThumbnailStore } from '../../../src/main/stores/thumbnails'

const p = (name: string): string => resolve('/docs', name)
const names = (l: readonly RecentFile[]): string[] => l.map((r) => `${r.name}${r.pinned ? '*' : ''}`)

describe('pinned recent files (M19)', () => {
  it('pins stay first, keep their place when reopened, and never count toward the limit', () => {
    let l: RecentFile[] = []
    for (const [i, n] of ['a.pdf', 'b.pdf', 'c.pdf'].entries()) l = pushRecent(l, p(n), 3, i, 'linux')
    expect(names(l)).toEqual(['c.pdf', 'b.pdf', 'a.pdf'])
    l = pinRecent(l, p('a.pdf'), true, 'linux')
    l = pinRecent(l, p('b.pdf'), true, 'linux')
    expect(names(l)).toEqual(['a.pdf*', 'b.pdf*', 'c.pdf'])
    // Reopening a pinned file keeps it pinned and where it was.
    l = pushRecent(l, p('a.pdf'), 3, 10, 'linux')
    expect(names(l)).toEqual(['a.pdf*', 'b.pdf*', 'c.pdf'])
    // The limit (here 2) counts only unpinned files.
    for (const [i, n] of ['d.pdf', 'e.pdf', 'f.pdf'].entries()) l = pushRecent(l, p(n), 2, 20 + i, 'linux')
    expect(names(l)).toEqual(['a.pdf*', 'b.pdf*', 'f.pdf', 'e.pdf'])
  })

  it('unpinning puts a file back among the others by when it was opened; unknown paths change nothing', () => {
    let l: RecentFile[] = []
    for (const [i, n] of ['a.pdf', 'b.pdf', 'c.pdf'].entries()) l = pushRecent(l, p(n), 10, i, 'linux')
    l = pinRecent(l, p('a.pdf'), true, 'linux')
    expect(names(l)).toEqual(['a.pdf*', 'c.pdf', 'b.pdf'])
    l = pinRecent(l, p('a.pdf'), false, 'linux')
    expect(names(l)).toEqual(['c.pdf', 'b.pdf', 'a.pdf'])
    expect(l[2]).not.toHaveProperty('pinned')
    expect(pinRecent(l, p('zzz.pdf'), true, 'linux')).toEqual(l)
  })
})

describe('ThumbnailStore (M19)', () => {
  const png = (extra = 0): Uint8Array => {
    const b = new Uint8Array(64 + extra)
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    return b
  }

  it('saves only small PNGs, reads them back by path, and prunes the rest', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'papertidy-thumbs-')), 'thumbnails')
    const t = new ThumbnailStore(dir, 'win32')
    expect(await t.save(p('a.pdf'), png())).toBe(true)
    expect(await t.save(p('b.pdf'), png())).toBe(true)
    expect(await t.save(p('c.pdf'), new Uint8Array([1, 2, 3]))).toBe(false)
    expect(await t.save(p('c.pdf'), png(MAX_THUMBNAIL_BYTES))).toBe(false)
    // Windows paths are the same file in any case.
    expect((await t.read(p('A.PDF')))?.byteLength).toBe(64)
    expect(await t.read(p('c.pdf'))).toBeNull()
    expect(readdirSync(dir)).toHaveLength(2)
    await t.prune([p('b.pdf')])
    expect(await t.read(p('a.pdf'))).toBeNull()
    expect(await t.read(p('b.pdf'))).not.toBeNull()
    expect(readdirSync(dir)).toHaveLength(1)
  })

  it('a missing folder is no thumbnails', async () => {
    const dir = join(tmpdir(), 'papertidy-no-such-thumbs-folder')
    const t = new ThumbnailStore(dir)
    expect(await t.read(p('a.pdf'))).toBeNull()
    await t.prune([])
    expect(existsSync(dir)).toBe(false)
  })
})

describe('ThumbnailStore.remove (M20 review)', () => {
  it('forgets one file’s thumbnail and leaves the others', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'papertidy-thumbs-')), 'thumbnails')
    const t = new ThumbnailStore(dir, 'linux')
    const png = new Uint8Array(64)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    await t.save(p('a.pdf'), png)
    await t.save(p('b.pdf'), png)
    await t.remove(p('a.pdf'))
    await t.remove(p('never.pdf'))
    expect(await t.read(p('a.pdf'))).toBeNull()
    expect(await t.read(p('b.pdf'))).not.toBeNull()
  })
})
