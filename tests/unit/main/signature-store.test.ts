import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SignatureStore, type Sealer } from '../../../src/main/stores/signature-store'
import {
  MAX_SIGNATURES,
  normalizeAngle,
  pointerAngle,
  strokesPayload,
  turnedBox,
  turnedCorners,
  unturnedSize,
  validatePayload,
  type SignaturePayload
} from '../../../src/shared/signing/signatures'

const dir = (): string => join(mkdtempSync(join(tmpdir(), 'papertidy-sigs-')), 'signatures')

/** A stand-in for safeStorage: XOR with a key, so sealed files don't show their JSON. */
function fakeSealer(): Sealer & { on: boolean; key: number } {
  const s = {
    on: true,
    key: 0x5a,
    available: () => s.on,
    seal: (t: string) => Buffer.from(Buffer.from(t, 'utf8').map((b) => b ^ s.key)),
    open: (b: Buffer) => {
      const t = Buffer.from(b.map((x) => x ^ s.key)).toString('utf8')
      if (!t.startsWith('{')) throw new Error('bad key')
      return t
    }
  }
  return s
}

const strokes: SignaturePayload = {
  type: 'strokes',
  width: 200,
  height: 60,
  strokes: [
    [
      [10, 30],
      [50, 50],
      [90, 10]
    ]
  ],
  color: [0, 0, 0.5],
  lineWidth: 2
}
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 7, 7])
const image: SignaturePayload = { type: 'image', width: 400, height: 100, png: PNG }

/** Every file in the folder, as text. */
const onDisk = (d: string): string =>
  readdirSync(d)
    .map((f) => readFileSync(join(d, f), 'utf8'))
    .join('\n')

describe('SignatureStore (M7)', () => {
  it('adds, lists, reads back and removes signatures and initials', async () => {
    const d = dir()
    const store = new SignatureStore(d, fakeSealer(), true)
    const a = await store.add('signature', 'draw', strokes)
    const b = await store.add('initials', 'image', image)
    const lib = await store.list()
    expect(lib).toMatchObject({ encrypted: true, encryptionAvailable: true, locked: false })
    expect(lib.entries.map((e) => [e.kind, e.source, e.aspect])).toEqual([
      ['signature', 'draw', 200 / 60],
      ['initials', 'image', 4]
    ])
    expect(await store.read(a.id)).toEqual(strokes)
    expect(await store.read(b.id)).toEqual(image)
    await store.remove(a.id)
    expect((await store.list()).entries.map((e) => e.id)).toEqual([b.id])
    await expect(store.read(a.id)).rejects.toThrow()
  })

  it('encrypted files show nothing of the signature; a new store over the same folder reads them', async () => {
    const d = dir()
    const sealer = fakeSealer()
    await new SignatureStore(d, sealer, true).add('signature', 'draw', strokes)
    const text = onDisk(d)
    expect(text).toContain('FOLIOSIG1 sealed')
    expect(text).not.toContain('strokes')
    expect(text).not.toContain('signature')
    const again = new SignatureStore(d, sealer, true)
    const [e] = (await again.list()).entries
    expect(await again.read(e?.id ?? '')).toEqual(strokes)
  })

  it('without OS encryption (or with the setting off) files are plain, and the library says so', async () => {
    const d = dir()
    const sealer = fakeSealer()
    sealer.on = false
    const store = new SignatureStore(d, sealer, true)
    await store.add('signature', 'type', image)
    expect(await store.list()).toMatchObject({ encrypted: false, encryptionAvailable: false })
    expect(onDisk(d)).toContain('FOLIOSIG1 plain')
    const off = new SignatureStore(dir(), fakeSealer(), false)
    expect((await off.list()).encrypted).toBe(false)
  })

  it('turning encryption off and on again rewrites every file, and nothing is lost', async () => {
    const d = dir()
    const store = new SignatureStore(d, fakeSealer(), true)
    const a = await store.add('signature', 'draw', strokes)
    const b = await store.add('initials', 'image', image)
    await store.setEncrypted(false)
    expect(onDisk(d)).not.toContain('FOLIOSIG1 sealed')
    expect(await store.read(b.id)).toEqual(image)
    await store.setEncrypted(true)
    expect(onDisk(d)).not.toContain('FOLIOSIG1 plain')
    expect(await store.read(a.id)).toEqual(strokes)
    expect((await store.list()).entries).toHaveLength(2)
  })

  it('a library sealed with another key is locked: nothing is shown or added; it can be cleared', async () => {
    const d = dir()
    const sealer = fakeSealer()
    await new SignatureStore(d, sealer, true).add('signature', 'draw', strokes)
    sealer.key = 0x33
    const store = new SignatureStore(d, sealer, true)
    expect(await store.list()).toMatchObject({ entries: [], locked: true })
    await expect(store.add('signature', 'draw', strokes)).rejects.toThrow()
    await store.clear()
    expect(await store.list()).toMatchObject({ entries: [], locked: false })
    await store.add('signature', 'draw', strokes)
    expect((await store.list()).entries).toHaveLength(1)
  })

  it('refuses bad payloads and ids, and stops at the limit; adds made at once all land', async () => {
    const store = new SignatureStore(dir(), fakeSealer(), true)
    await expect(
      store.add('signature', 'image', { ...image, png: new Uint8Array([1, 2, 3]) })
    ).rejects.toThrow()
    await expect(store.add('signature', 'draw', { ...strokes, strokes: [] })).rejects.toThrow()
    await expect(store.read('../../settings')).rejects.toThrow()
    await Promise.all(Array.from({ length: MAX_SIGNATURES }, () => store.add('initials', 'draw', strokes)))
    expect((await store.list()).entries).toHaveLength(MAX_SIGNATURES)
    await expect(store.add('initials', 'draw', strokes)).rejects.toThrow(/full/)
  })
})

describe('validatePayload', () => {
  it('keeps well-formed strokes and PNGs, as clean copies', () => {
    expect(validatePayload(strokes)).toEqual(strokes)
    const v = validatePayload({ ...image, extra: 'dropped' })
    expect(v).toEqual(image)
    expect(v).not.toHaveProperty('extra')
  })

  it('refuses wrong shapes, numbers out of range, non-PNG bytes and points outside the box', () => {
    for (const bad of [
      null,
      'x',
      { ...strokes, type: 'svg' },
      { ...strokes, width: 0 },
      { ...strokes, width: Number.NaN },
      { ...strokes, color: [2, 0, 0] },
      { ...strokes, lineWidth: 0 },
      {
        ...strokes,
        strokes: [
          [
            [10, 30],
            [500, 30]
          ]
        ]
      },
      { ...strokes, strokes: [[['a', 1]]] },
      { ...image, png: [0x89, 0x50] },
      { ...image, png: new Uint8Array(16) }
    ])
      expect(validatePayload(bad)).toBeNull()
  })
})

describe('strokesPayload', () => {
  it('crops drawn strokes to the ink plus the line width, in points', () => {
    const p = strokesPayload(
      [
        [
          [100, 50],
          [200, 90]
        ],
        [[150, 70]]
      ],
      0.5,
      2,
      [0]
    )
    expect(p).toEqual({
      type: 'strokes',
      width: 54,
      height: 24,
      strokes: [
        [
          [2, 2],
          [52, 22]
        ],
        [[27, 12]]
      ],
      color: [0],
      lineWidth: 2
    })
    expect(validatePayload(p)).toEqual(p)
    expect(strokesPayload([], 1, 2, [0])).toBeNull()
  })
})

describe('signature turning geometry', () => {
  it('turned boxes and corners', () => {
    expect(turnedBox([100, 100], 200, 50, 0)).toEqual([0, 75, 200, 125])
    expect(turnedBox([100, 100], 200, 50, 90).map((v) => Math.round(v))).toEqual([75, 0, 125, 200])
    const c = turnedCorners([0, 0], 200, 50, 90).map((p) => p.map((v) => Math.round(v)))
    // Turned clockwise on screen (y down): the top-left corner goes to the top-right.
    expect(c[0]).toEqual([25, -100])
  })

  it('recovers the unturned size from the box, at any angle (45° too)', () => {
    for (const deg of [0, 30, 45, 90, 135, 200]) {
      const box = turnedBox([0, 0], 160, 40, deg)
      const s = unturnedSize(box, 4, deg)
      expect(s.width, `${deg}`).toBeCloseTo(160, 6)
      expect(s.height, `${deg}`).toBeCloseTo(40, 6)
    }
  })

  it('pointer angles and snapping', () => {
    expect(pointerAngle([0, 0], [0, -10])).toBeCloseTo(0)
    expect(pointerAngle([0, 0], [10, 0])).toBeCloseTo(90)
    expect(pointerAngle([0, 0], [-10, 0])).toBeCloseTo(-90)
    expect(normalizeAngle(-90)).toBe(270)
    expect(normalizeAngle(52, 15)).toBe(45)
    expect(normalizeAngle(368, 15)).toBe(15)
    expect(normalizeAngle(359.96)).toBe(0)
  })
})
