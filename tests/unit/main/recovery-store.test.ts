import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RecoveryStore } from '../../../src/main/recovery-store'

const dir = () => join(mkdtempSync(join(tmpdir(), 'folio-recovery-test-')), 'recovery')
const doc = join(tmpdir(), 'Report.pdf')

describe('RecoveryStore', () => {
  it('writes one entry per file, lists it, and overwrites it on the next write', async () => {
    const d = dir()
    const store = new RecoveryStore(d)
    await store.write(doc, new TextEncoder().encode('%PDF v1'), 1000)
    await store.write(doc, new TextEncoder().encode('%PDF v2'), 2000)
    const list = await new RecoveryStore(d).list()
    expect(list).toEqual([
      { id: RecoveryStore.idFor(doc), path: doc, name: 'Report.pdf', savedAt: 2000, size: 7 }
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
})
