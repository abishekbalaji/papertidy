import type * as Mupdf from 'mupdf'
import { fontKey, winAnsiByte, type FontRef } from '../../shared/text/fonts'
import { mupdfModule } from '../annotations/annotations'
import { operandText } from './write'

/**
 * Fonts for added text (M8, S36). Standard-14 fonts are written as simple
 * WinAnsi fonts and not embedded. Every other font is embedded as a Type0
 * Identity-H font with a ToUnicode map (so text extracts and searches),
 * subset to the glyphs used: in a scratch document, because
 * `subsetFonts()` would subset every font of the real one (D-003).
 */
export interface LoadedFont {
  readonly key: string
  readonly ref: FontRef
  /** A standard-14 font written with WinAnsi encoding. */
  readonly simple: boolean
  /** Width of `s` at `size`, in points. */
  width(s: string, size: number): number
  /** The characters this font can't show (each once, in order). */
  missing(s: string): string[]
  /** `s` as a string operand for Tj/TJ (literal for simple fonts, glyph ids in hex otherwise). */
  encode(s: string): string
  /** A space's advance, in em (1000ths of a TJ unit × 1000), for justified lines. */
  readonly spaceAdvance: number
}

const cache = new Map<string, { font: Mupdf.Font; bytes: Uint8Array | null }>()

/** The 16 most recent embedded fonts stay parsed; system fonts can be large. */
const MAX_CACHED = 16

function mupdfFont(
  ref: FontRef,
  bytes: Uint8Array | undefined
): { font: Mupdf.Font; bytes: Uint8Array | null } {
  const key = fontKey(ref)
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const M = mupdfModule()
  let entry: { font: Mupdf.Font; bytes: Uint8Array | null }
  if (ref.kind === 'standard') entry = { font: new M.Font(ref.name), bytes: null }
  else {
    if (!bytes) throw new Error(`The font ${key} wasn't sent`)
    const name = ref.kind === 'bundled' ? ref.id : ref.postscriptName || 'Font'
    entry = { font: new M.Font(name, bytes, ref.kind === 'system' ? ref.index : 0), bytes }
  }
  cache.set(key, entry)
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  return entry
}

export function loadFont(ref: FontRef, bytes?: Uint8Array): LoadedFont {
  const { font } = mupdfFont(ref, bytes)
  const simple = ref.kind === 'standard'
  const gid = (ch: string): number => font.encodeCharacter(ch)
  const advance = (ch: string): number => font.advanceGlyph(gid(ch))
  return {
    key: fontKey(ref),
    ref,
    simple,
    width(s, size) {
      let w = 0
      for (const ch of s) w += advance(ch)
      return w * size
    },
    missing(s) {
      const out: string[] = []
      for (const ch of s) {
        if (ch === '\n' || out.includes(ch)) continue
        const ok = simple
          ? winAnsiByte(ch) !== null && (ch === ' ' || gid(ch) !== 0)
          : ch === ' ' || gid(ch) !== 0
        if (!ok) out.push(ch)
      }
      return out
    },
    encode(s) {
      if (simple) {
        const bytes = Uint8Array.from(Array.from(s), (ch) => winAnsiByte(ch) ?? 0x3f)
        return operandText({ kind: 'string', bytes, hex: false })
      }
      return `<${Array.from(s, (ch) => gid(ch).toString(16).padStart(4, '0')).join('')}>`
    },
    spaceAdvance: advance(' ')
  }
}

/**
 * The font's PDF object in `doc`, ready for a resource dictionary.
 * Embedded fonts are subset to the glyphs of `text`.
 */
export function fontObject(doc: Mupdf.PDFDocument, f: LoadedFont, text: string): Mupdf.PDFObject {
  const { font } = mupdfFont(f.ref, undefined)
  if (f.simple) return doc.addSimpleFont(font, 'Latin')
  const M = mupdfModule()
  const scratch = new M.PDFDocument()
  try {
    const ref = scratch.addFont(font)
    // A page that uses every glyph of the text, so the subset keeps them.
    const used = `${text.replace(/\n/g, '')} `
    const content = `BT /F 1 Tf ${f.encode(used)} Tj ET`
    scratch.insertPage(
      -1,
      scratch.addPage([0, 0, 10, 10], 0, scratch.addObject({ Font: { F: ref } }), content)
    )
    scratch.subsetFonts()
    return doc.graftObject(scratch.findPage(0).get('Resources', 'Font', 'F'))
  } finally {
    scratch.destroy()
  }
}
