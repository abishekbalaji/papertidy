import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_STAMP_BYTES, StampStore, imageType } from '../../../src/main/stores/stamp-store'

const dir = () => join(mkdtempSync(join(tmpdir(), 'papertidy-stamps-')), 'stamps')
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])

describe('StampStore', () => {
  it('knows PNG and JPEG by their bytes', () => {
    expect(imageType(png)).toBe('png')
    expect(imageType(jpeg)).toBe('jpeg')
    expect(imageType(new TextEncoder().encode('GIF89a'))).toBeNull()
  })

  it('adds, lists by name, reads and removes stamps', async () => {
    const store = new StampStore(dir())
    // A path as this system's dialogs give it (a Windows path is one odd name on macOS and Linux).
    const a = await store.add(png, join('pictures', 'Signature.png'))
    const b = await store.add(jpeg, 'approved by me.jpg')
    expect(await store.list()).toEqual([
      { id: b.id, name: 'approved by me', type: 'jpeg' },
      { id: a.id, name: 'Signature', type: 'png' }
    ])
    expect([...(await store.read(a.id))]).toEqual([...png])
    await store.remove(a.id)
    expect((await store.list()).map((s) => s.name)).toEqual(['approved by me'])
  })

  it('refuses other files, huge ones and unknown ids', async () => {
    const store = new StampStore(dir())
    await expect(store.add(new TextEncoder().encode('not an image'), 'x.png')).rejects.toThrow('PNG and JPEG')
    await expect(store.add(new Uint8Array(MAX_STAMP_BYTES + 1), 'big.png')).rejects.toThrow('too large')
    await expect(store.read('../../etc/passwd')).rejects.toThrow('Unknown stamp')
  })
})
