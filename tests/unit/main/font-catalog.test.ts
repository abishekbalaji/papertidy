import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  readFontFaces,
  readFontFile,
  scanFonts,
  systemFontDirs
} from '../../../src/main/services/font-catalog'
import { slack } from '../../support/timing'

const noto = (dir: string, file: string): string =>
  join(__dirname, '../../../node_modules/@expo-google-fonts', dir, file)

const fromBuffer =
  (b: Uint8Array) =>
  (offset: number, length: number): Promise<Uint8Array> =>
    Promise.resolve(b.subarray(offset, offset + length))

describe('font catalogue (S39)', () => {
  it('reads family, style, weight, italic and the embedding licence', async () => {
    const [regular] = await readFontFile(noto('noto-sans', '400Regular/NotoSans_400Regular.ttf'))
    expect(regular).toMatchObject({
      family: 'Noto Sans',
      style: 'Regular',
      weight: 400,
      italic: false,
      embeddable: true,
      postscriptName: 'NotoSans-Regular'
    })
    const [boldItalic] = await readFontFile(noto('noto-serif', '700Bold_Italic/NotoSerif_700Bold_Italic.ttf'))
    expect(boldItalic).toMatchObject({ family: 'Noto Serif', weight: 700, italic: true })
  })

  it('a font whose licence restricts embedding is marked as such; junk is no font', async () => {
    const bytes = new Uint8Array(readFileSync(noto('noto-sans', '400Regular/NotoSans_400Regular.ttf')))
    // Find the OS/2 table and set fsType to 0x0002 (restricted licence).
    const count = (bytes[4] ?? 0) * 256 + (bytes[5] ?? 0)
    for (let k = 0; k < count; k++) {
      const r = 12 + k * 16
      if (String.fromCharCode(...bytes.subarray(r, r + 4)) !== 'OS/2') continue
      const off = new DataView(bytes.buffer).getUint32(r + 8)
      bytes[off + 8] = 0
      bytes[off + 9] = 2
    }
    expect((await readFontFaces(fromBuffer(bytes)))[0]?.embeddable).toBe(false)
    expect(await readFontFaces(fromBuffer(new TextEncoder().encode('not a font at all')))).toEqual([])
  })

  it('scans the system font folders quickly (Windows dev machine)', async () => {
    const dirs = systemFontDirs(process.platform).filter((d) => existsSync(d))
    if (dirs.length === 0 || process.platform !== 'win32') return
    const t0 = performance.now()
    const fonts = await scanFonts(dirs)
    const ms = performance.now() - t0
    process.stdout.write(
      `SPIKE S39 ${fonts.length} faces in ${Math.round(ms)} ms; collections: ${fonts.filter((f) => f.index > 0).length}; not embeddable: ${fonts.filter((f) => !f.embeddable).length}\n`
    )
    expect(fonts.some((f) => f.family === 'Arial' && f.weight === 400 && !f.italic)).toBe(true)
    expect(ms).toBeLessThan(10_000 * slack)
  })
})
