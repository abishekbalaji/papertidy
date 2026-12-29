import { describe, expect, it } from 'vitest'
import { FileWatcher, type ExternalChange } from '../../../src/main/files/file-watcher'

function setup() {
  const disk = new Map<string, { mtimeMs: number; size: number }>()
  const changes: [string, ExternalChange][] = []
  const watcher = new FileWatcher(
    (p, c) => changes.push([p, c]),
    (p) => Promise.resolve(disk.get(p) ?? null)
  )
  return { disk, changes, watcher }
}

describe('FileWatcher', () => {
  it('reports a change by another program once', async () => {
    const { disk, changes, watcher } = setup()
    disk.set('a.pdf', { mtimeMs: 1, size: 10 })
    await watcher.watch(['a.pdf'])
    await watcher.check()
    expect(changes).toEqual([])
    disk.set('a.pdf', { mtimeMs: 2, size: 10 })
    await watcher.check()
    await watcher.check()
    expect(changes).toEqual([['a.pdf', 'modified']])
  })

  it('ignores PaperTidy’s own writes', async () => {
    const { disk, changes, watcher } = setup()
    disk.set('a.pdf', { mtimeMs: 1, size: 10 })
    await watcher.watch(['a.pdf'])
    await watcher.writing('a.pdf', async () => {
      disk.set('a.pdf', { mtimeMs: 5, size: 12 })
      // A check during the write sees nothing.
      await watcher.check()
    })
    await watcher.check()
    expect(changes).toEqual([])
  })

  it('reports deletion, then the file coming back', async () => {
    const { disk, changes, watcher } = setup()
    disk.set('a.pdf', { mtimeMs: 1, size: 10 })
    await watcher.watch(['a.pdf'])
    disk.delete('a.pdf')
    await watcher.check()
    disk.set('a.pdf', { mtimeMs: 3, size: 11 })
    await watcher.check()
    expect(changes).toEqual([
      ['a.pdf', 'deleted'],
      ['a.pdf', 'modified']
    ])
  })

  it('only watches open files; a newly watched file starts from its current state', async () => {
    const { disk, changes, watcher } = setup()
    disk.set('a.pdf', { mtimeMs: 1, size: 1 })
    disk.set('b.pdf', { mtimeMs: 1, size: 1 })
    await watcher.watch(['a.pdf'])
    disk.set('b.pdf', { mtimeMs: 2, size: 1 })
    await watcher.watch(['b.pdf'])
    disk.set('a.pdf', { mtimeMs: 9, size: 1 })
    await watcher.check()
    expect(changes).toEqual([])
  })
})
