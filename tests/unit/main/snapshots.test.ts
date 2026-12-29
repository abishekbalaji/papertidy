import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SnapshotStore } from '../../../src/main/stores/snapshots'

const root = () => mkdtempSync(join(tmpdir(), 'papertidy-snap-test-'))

describe('SnapshotStore', () => {
  it('creates, reads and removes snapshots in a per-process folder', async () => {
    const r = root()
    const store = new SnapshotStore(r, 4242)
    const id = await store.create(new TextEncoder().encode('%PDF before'))
    expect(readdirSync(join(r, '4242'))).toEqual([`${id}.pdf`])
    expect((await store.read(id)).toString()).toBe('%PDF before')
    expect(store.count()).toBe(1)
    await store.remove(id)
    expect(readdirSync(join(r, '4242'))).toEqual([])
    await expect(store.read(id)).rejects.toThrow('Unknown snapshot')
  })

  it('refuses ids it did not create (no paths from the renderer)', async () => {
    const store = new SnapshotStore(root(), 1)
    await expect(store.read('../../etc/passwd')).rejects.toThrow('Unknown snapshot')
  })

  it('clearSync deletes this run’s folder', async () => {
    const r = root()
    const store = new SnapshotStore(r, 7)
    await store.create(new Uint8Array([1]))
    store.clearSync()
    expect(existsSync(join(r, '7'))).toBe(false)
    expect(store.count()).toBe(0)
  })

  it('sweepStale removes folders of dead runs only', async () => {
    const r = root()
    for (const pid of ['100', '200', 'notes']) {
      mkdirSync(join(r, pid))
      writeFileSync(join(r, pid, 'x.pdf'), 'x')
    }
    const store = new SnapshotStore(r, 300)
    await store.create(new Uint8Array([1]))
    const removed = await store.sweepStale((pid) => pid === 200)
    expect(removed).toBe(1)
    expect(readdirSync(r).sort()).toEqual(['200', '300', 'notes'])
  })
})
