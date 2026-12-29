import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RecoveryStore } from '../../../src/main/stores/recovery-store'

const dir = () => join(mkdtempSync(join(tmpdir(), 'papertidy-recovery-test-')), 'recovery')
const doc = join(tmpdir(), 'Report.pdf')

describe('RecoveryStore', () => {
  it('writes one entry per file, lists it, and overwrites it on the next write', async () => {
    const d = dir()
    const store = new RecoveryStore(d)
    await store.write(doc, new TextEncoder().encode('%PDF v1'), 1000)
    await store.write(doc, new TextEncoder().encode('%PDF v2'), 2000)
    const list = await new RecoveryStore(d).list()
    expect(list).toEqual([
      { id: RecoveryStore.idFor(doc), path: doc, name: 'Report.pdf', untitled: false, savedAt: 2000, size: 7 }
    ])
    expect((await new RecoveryStore(d).take(list[0]?.id ?? ''))?.bytes.toString()).toBe('%PDF v2')
  })

  it('a clean quit removes only this run’s entries', async () => {
    const d = dir()
    const previous = new RecoveryStore(d)
    await previous.write(join(tmpdir(), 'old.pdf'), new Uint8Array([1]))
    const run = new RecoveryStore(d)
    await run.write(doc, new Uint8Array([2]))
    run.clearOwnSync()
    expect((await run.list()).map((e) => e.name)).toEqual(['old.pdf'])
  })

  it('a taken (restored) entry belongs to this run', async () => {
    const d = dir()
    await new RecoveryStore(d).write(doc, new Uint8Array([1]))
    const run = new RecoveryStore(d)
    const [entry] = await run.list()
    expect(await run.take(entry?.id ?? '')).not.toBeNull()
    run.clearOwnSync()
    expect(await run.list()).toEqual([])
  })

  it('remove and discard delete the entry; bad ids and incomplete entries are ignored', async () => {
    const d = dir()
    const store = new RecoveryStore(d)
    await store.write(doc, new Uint8Array([1]))
    await store.remove(doc)
    expect(readdirSync(d)).toEqual([])
    await store.discard('../../etc')
    expect(await store.take('../../etc')).toBeNull()
    // A PDF without its marker (crash mid-write) is not offered.
    writeFileSync(join(d, `${'a'.repeat(40)}.pdf`), 'x')
    writeFileSync(join(d, `${'b'.repeat(40)}.json`), '{not json')
    expect(await store.list()).toEqual([])
    expect(existsSync(d)).toBe(true)
  })

  it('a document without a file (M5) is kept by its key and listed by its name', async () => {
    const d = dir()
    const store = new RecoveryStore(d)
    await store.writeUntitled('0b6e-4c1a', 'Merged', new TextEncoder().encode('%PDF m'), 3000)
    const [entry] = await new RecoveryStore(d).list()
    expect(entry).toMatchObject({ path: '', name: 'Merged.pdf', untitled: true, savedAt: 3000 })
    const taken = await new RecoveryStore(d).take(entry?.id ?? '')
    expect(taken).toMatchObject({ path: '', name: 'Merged.pdf' })
    // Names are plain file names; keys are checked.
    await store.writeUntitled('k2', '../evil:name?.pdf', new TextEncoder().encode('%PDF'), 4000)
    expect((await store.list())[0]?.name).toBe('..evilname.pdf')
    await expect(store.writeUntitled('../x', 'a', new Uint8Array(1))).rejects.toThrow()
    await store.removeUntitled('0b6e-4c1a')
    await store.removeUntitled('k2')
    expect(await store.list()).toEqual([])
  })
})
