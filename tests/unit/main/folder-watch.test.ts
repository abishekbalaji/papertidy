import { describe, expect, it } from 'vitest'
import { FolderWatch } from '../../../src/main/files/folder-watch'

/** A folder in memory: path → [size, mtime]. */
function fake(): {
  files: Map<string, [number, number]>
  watch: (includeExisting: boolean) => { w: FolderWatch; ready: string[] }
} {
  const files = new Map<string, [number, number]>()
  return {
    files,
    watch: (includeExisting) => {
      const ready: string[] = []
      const w = new FolderWatch(
        '/in',
        (p) => ready.push(p),
        includeExisting,
        () => Promise.resolve([...files.keys()]),
        (p) => {
          const f = files.get(p)
          return Promise.resolve(f ? { size: f[0], mtimeMs: f[1] } : null)
        }
      )
      return { w, ready }
    }
  }
}

describe('FolderWatch (M18)', () => {
  it('leaves existing files alone, then reports a new one once it stops changing', async () => {
    const f = fake()
    f.files.set('/in/old.pdf', [100, 1])
    const { w, ready } = f.watch(false)
    await w.poll()
    f.files.set('/in/new.pdf', [10, 2])
    await w.poll()
    expect(ready).toEqual([])
    // Still being copied.
    f.files.set('/in/new.pdf', [50, 3])
    await w.poll()
    expect(ready).toEqual([])
    await w.poll()
    expect(ready).toEqual(['/in/new.pdf'])
    // Never twice.
    await w.poll()
    await w.poll()
    expect(ready).toEqual(['/in/new.pdf'])
  })

  it('processes existing files when asked, and a replaced file again', async () => {
    const f = fake()
    f.files.set('/in/a.pdf', [100, 1])
    const { w, ready } = f.watch(true)
    await w.poll()
    await w.poll()
    expect(ready).toEqual(['/in/a.pdf'])
    f.files.set('/in/a.pdf', [120, 5])
    await w.poll()
    await w.poll()
    expect(ready).toEqual(['/in/a.pdf', '/in/a.pdf'])
  })

  it('waits on empty files and forgets deleted ones', async () => {
    const f = fake()
    const { w, ready } = f.watch(false)
    await w.poll()
    f.files.set('/in/b.pdf', [0, 1])
    await w.poll()
    await w.poll()
    expect(ready).toEqual([])
    f.files.delete('/in/b.pdf')
    await w.poll()
    f.files.set('/in/b.pdf', [80, 2])
    await w.poll()
    await w.poll()
    expect(ready).toEqual(['/in/b.pdf'])
  })
})
