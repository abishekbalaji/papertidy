import { promises as fsp } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'

/**
 * System fonts (M8): the OS font folders are scanned and each font file's
 * names and embedding licence are read from its tables (sfnt: TrueType,
 * OpenType/CFF and collections), reading only the few bytes needed.
 */

export interface FontFaceInfo {
  readonly family: string
  readonly style: string
  readonly fullName: string
  readonly postscriptName: string
  /** 100–900 (OS/2 usWeightClass). */
  readonly weight: number
  readonly italic: boolean
  /** The licence allows embedding in documents (OS/2 fsType; restricted and bitmap-only don't). */
  readonly embeddable: boolean
  /** The face's index in a collection (.ttc), else 0. */
  readonly index: number
}

/** Reads `length` bytes at `offset` (fewer at the end of the file). */
type Reader = (offset: number, length: number) => Promise<Uint8Array>

const u16 = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0)
const u32 = (b: Uint8Array, at: number): number => (u16(b, at) * 0x10000 + u16(b, at + 2)) >>> 0
const tag = (b: Uint8Array, at: number): string =>
  String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0)

const SFNT = new Set(['\x00\x01\x00\x00', 'OTTO', 'true'])

function decodeName(bytes: Uint8Array, platform: number): string {
  if (platform === 0 || platform === 3) {
    let s = ''
    for (let k = 0; k + 1 < bytes.length; k += 2) s += String.fromCharCode(u16(bytes, k))
    return s
  }
  // Mac Roman: ASCII is enough for names PaperTidy shows.
  return String.fromCharCode(...bytes.filter((c) => c < 128))
}

async function readFace(read: Reader, base: number, index: number): Promise<FontFaceInfo | null> {
  const head = await read(base, 12)
  if (!SFNT.has(tag(head, 0))) return null
  const count = u16(head, 4)
  if (count === 0 || count > 200) return null
  const dir = await read(base + 12, count * 16)
  const tables = new Map<string, { offset: number; length: number }>()
  for (let k = 0; k < count; k++)
    tables.set(tag(dir, k * 16), { offset: u32(dir, k * 16 + 8), length: u32(dir, k * 16 + 12) })
  const nameT = tables.get('name')
  if (!nameT || nameT.length > 1 << 20) return null
  const name = await read(nameT.offset, nameT.length)
  const records = u16(name, 2)
  const strings = u16(name, 4)
  // For each name id: prefer Windows English, then any Windows, Unicode, Mac.
  const best = new Map<number, { rank: number; text: string }>()
  for (let k = 0; k < records; k++) {
    const r = 6 + k * 12
    const platform = u16(name, r)
    const lang = u16(name, r + 4)
    const id = u16(name, r + 6)
    if (![1, 2, 4, 6, 16, 17].includes(id)) continue
    const rank = platform === 3 ? (lang === 0x409 ? 0 : 1) : platform === 0 ? 2 : platform === 1 ? 3 : 9
    if ((best.get(id)?.rank ?? 10) <= rank) continue
    const len = u16(name, r + 8)
    const off = strings + u16(name, r + 10)
    best.set(id, { rank, text: decodeName(name.subarray(off, off + len), platform).trim() })
  }
  const get = (id: number): string => best.get(id)?.text ?? ''
  const family = get(16) || get(1)
  if (!family) return null
  let weight = 400
  let fsType = 0
  let selection = 0
  const os2 = tables.get('OS/2')
  if (os2 && os2.length >= 64) {
    const t = await read(os2.offset, 64)
    weight = u16(t, 4) || 400
    fsType = u16(t, 8)
    selection = u16(t, 62)
  }
  const style = get(17) || get(2) || 'Regular'
  return {
    family,
    style,
    fullName: get(4) || `${family} ${style}`,
    postscriptName: get(6),
    weight,
    italic: (selection & 1) !== 0 || /italic|oblique/i.test(style),
    // Bit 1: restricted licence; bit 9: bitmap embedding only.
    embeddable: (fsType & 0x0002) === 0 && (fsType & 0x0200) === 0,
    index
  }
}

/** Every face in a font file (several for a collection). */
export async function readFontFaces(read: Reader): Promise<FontFaceInfo[]> {
  const head = await read(0, 12)
  if (tag(head, 0) !== 'ttcf') {
    const one = await readFace(read, 0, 0)
    return one ? [one] : []
  }
  const n = Math.min(u32(head, 8), 64)
  const offsets = await read(12, n * 4)
  const out: FontFaceInfo[] = []
  for (let k = 0; k < n; k++) {
    const face = await readFace(read, u32(offsets, k * 4), k)
    if (face) out.push(face)
  }
  return out
}

export async function readFontFile(path: string): Promise<FontFaceInfo[]> {
  const fh = await fsp.open(path, 'r')
  try {
    return await readFontFaces(async (offset, length) => {
      const buf = new Uint8Array(length)
      const { bytesRead } = await fh.read(buf, 0, length, offset)
      return buf.subarray(0, bytesRead)
    })
  } catch {
    return []
  } finally {
    await fh.close()
  }
}

/** The folders where each OS keeps fonts (system-wide, then the user's). */
export function systemFontDirs(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = process.env): string[] {
  const home = homedir()
  if (platform === 'win32')
    return [
      join(env['WINDIR'] ?? 'C:\\Windows', 'Fonts'),
      ...(env['LOCALAPPDATA'] ? [join(env['LOCALAPPDATA'], 'Microsoft', 'Windows', 'Fonts')] : [])
    ]
  if (platform === 'darwin')
    return ['/System/Library/Fonts', '/Library/Fonts', join(home, 'Library', 'Fonts')]
  return [
    '/usr/share/fonts',
    '/usr/local/share/fonts',
    join(home, '.local', 'share', 'fonts'),
    join(home, '.fonts')
  ]
}

export interface SystemFont extends FontFaceInfo {
  readonly path: string
}

const FONT_EXT = new Set(['.ttf', '.otf', '.ttc', '.otc'])

/** Every font face under `dirs` (recursively, a few levels deep), sorted by family and style. */
export async function scanFonts(dirs: readonly string[]): Promise<SystemFont[]> {
  const files: string[] = []
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1)
      else if (e.isFile() && FONT_EXT.has(extname(e.name).toLowerCase())) files.push(p)
    }
  }
  for (const d of dirs) await walk(d, 0)
  const out: SystemFont[] = []
  // A few files at a time: fast, without opening hundreds of handles at once.
  for (let k = 0; k < files.length; k += 16) {
    const batch = await Promise.all(
      files.slice(k, k + 16).map(async (path) => (await readFontFile(path)).map((f) => ({ ...f, path })))
    )
    out.push(...batch.flat())
  }
  return out.sort(
    (a, b) => a.family.localeCompare(b.family) || a.weight - b.weight || Number(a.italic) - Number(b.italic)
  )
}
