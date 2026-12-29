import { promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { isOcrCode, type OcrModel } from '@shared/text/ocr'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/** Larger than any Tesseract model (best float models are ~100 MB). */
export const MAX_MODEL_BYTES = 300 * 1024 * 1024

/**
 * OCR languages the user added (M11): Tesseract `.traineddata` files kept
 * gzipped as `userData/tessdata/<code>.traineddata.gz`. The app protocol
 * serves them next to the bundled ones (tesseract/lang/), so the OCR
 * workers load every language by its code (D-034).
 */
export class OcrModelStore {
  constructor(
    private readonly dir: string,
    private readonly bundled: readonly string[]
  ) {}

  async list(): Promise<OcrModel[]> {
    let names: string[]
    try {
      names = await fsp.readdir(this.dir)
    } catch {
      return []
    }
    const out: OcrModel[] = []
    for (const name of names.sort()) {
      const code = name.endsWith('.traineddata.gz') ? name.slice(0, -'.traineddata.gz'.length) : ''
      if (!isOcrCode(code) || this.bundled.includes(code)) continue
      const st = await fsp.stat(join(this.dir, name)).catch(() => null)
      if (st?.isFile()) out.push({ code, size: st.size })
    }
    return out
  }

  /** Adds the model at `path` (named `<code>.traineddata`, optionally .gz). Throws a readable message. */
  async import(path: string): Promise<OcrModel> {
    const name = basename(path)
    const m = /^(.+)\.traineddata(\.gz)?$/i.exec(name)
    const code = m?.[1] ?? ''
    if (!m || !isOcrCode(code))
      throw new Error(
        'Choose a Tesseract language file named like “chi_sim.traineddata” (letters, digits and _ only).'
      )
    if (this.bundled.includes(code)) throw new Error(`“${code}” is already included with PaperTidy.`)
    const st = await fsp.stat(path)
    if (st.size > MAX_MODEL_BYTES) throw new Error('That file is too large to be a Tesseract language file.')
    const raw = new Uint8Array(await fsp.readFile(path))
    let data: Uint8Array
    try {
      data = m[2] ? new Uint8Array(await gunzipAsync(raw)) : raw
    } catch {
      throw new Error('That file isn’t a readable Tesseract language file.')
    }
    if (!looksLikeTraineddata(data)) throw new Error('That file isn’t a Tesseract language file.')
    await fsp.mkdir(this.dir, { recursive: true })
    const target = this.fileOf(code)
    const tmp = `${target}.${process.pid}.tmp`
    await fsp.writeFile(tmp, await gzipAsync(data))
    await fsp.rename(tmp, target)
    return { code, size: (await fsp.stat(target)).size }
  }

  async remove(code: string): Promise<void> {
    if (!isOcrCode(code) || this.bundled.includes(code)) return
    await fsp.rm(this.fileOf(code), { force: true })
  }

  /** For the app protocol: the file for `tesseract/lang/<name>`, if it is an imported model. */
  fileFor(name: string): string | null {
    const m = /^([^/\\]+)\.traineddata\.gz$/.exec(name)
    const code = m?.[1] ?? ''
    return isOcrCode(code) && !this.bundled.includes(code) ? this.fileOf(code) : null
  }

  private fileOf(code: string): string {
    return join(this.dir, `${code}.traineddata.gz`)
  }
}

/**
 * A Tesseract model starts with its number of components (int32) and then
 * one 64-bit offset per component, -1 for a missing one.
 */
export function looksLikeTraineddata(b: Uint8Array): boolean {
  if (b.length < 4) return false
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const n = view.getInt32(0, true)
  if (n < 1 || n > 64 || b.length < 4 + 8 * n) return false
  for (let i = 0; i < n; i++) {
    const off = view.getBigInt64(4 + 8 * i, true)
    if (off !== -1n && (off < 0n || off > BigInt(b.length))) return false
  }
  return true
}
