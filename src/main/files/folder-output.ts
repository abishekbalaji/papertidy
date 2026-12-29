import { promises as fsp } from 'node:fs'
import { basename, join } from 'node:path'
import { writeFileAtomic } from './atomic-write'

/** Files a renderer may write into a folder the user chose (M5: split; M14: images). */
export interface OutputFile {
  readonly name: string
  readonly bytes: Uint8Array
}

/** File types a renderer may write into a chosen folder: PDFs (M5 split) and images (M14 export). */
const OUTPUT_TYPES = new Set(['pdf', 'png', 'jpg', 'webp', 'jp2', 'j2k'])

/** A plain file name of an allowed type: no folders, reserved characters or control characters; at most 200 characters. */
export function isPlainOutputName(name: string): boolean {
  const dot = name.lastIndexOf('.')
  if (name.length < 5 || name.length > 200 || dot < 1) return false
  if (!OUTPUT_TYPES.has(name.slice(dot + 1).toLowerCase())) return false
  if (name !== basename(name) || name.startsWith('.') || name.endsWith(' ')) return false
  for (const ch of name) if (ch < ' ' || '/\\:*?"<>|'.includes(ch)) return false
  return true
}

/** A plain PDF file name (as isPlainOutputName, .pdf only). */
export function isPlainPdfName(name: string): boolean {
  return name.toLowerCase().endsWith('.pdf') && isPlainOutputName(name)
}

/** Checks the renderer's list: an array of { name, bytes } with valid, distinct names. */
export function parseOutputFiles(v: unknown): OutputFile[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 10_000) return null
  const out: OutputFile[] = []
  const seen = new Set<string>()
  for (const item of v as unknown[]) {
    if (item === null || typeof item !== 'object') return null
    const { name, bytes } = item as Record<string, unknown>
    if (typeof name !== 'string' || !isPlainOutputName(name) || !(bytes instanceof ArrayBuffer)) return null
    // Windows and macOS file names ignore case.
    if (seen.has(name.toLowerCase())) return null
    seen.add(name.toLowerCase())
    out.push({ name, bytes: new Uint8Array(bytes) })
  }
  return out
}

/** Which of the names already exist in `dir`. */
export async function existingNames(dir: string, names: readonly string[]): Promise<string[]> {
  const out: string[] = []
  for (const n of names) {
    try {
      await fsp.stat(join(dir, n))
      out.push(n)
    } catch {
      // Not there: fine.
    }
  }
  return out
}

/** Writes each file atomically (rule 1: temp file, flush, rename). */
export async function writeOutputs(dir: string, files: readonly OutputFile[]): Promise<void> {
  for (const f of files) await writeFileAtomic(join(dir, f.name), f.bytes, { keepBackup: false })
}
