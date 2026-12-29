import type { TextLineInfo } from '../engine-types'
import {
  BUNDLED_FAMILIES,
  familyStyle,
  STANDARD_FAMILIES,
  winAnsiByte,
  type FontFamily,
  type FontRef
} from './fonts'

/**
 * The closest font PaperTidy has for text that replaces a line (X1, D-045): the
 * same family by name (its subset prefix and style suffixes dropped), among
 * the bundled Noto fonts and this computer's embeddable fonts (M8 keeps
 * fonts whose licence forbids embedding out of `system`); then the
 * standard 14 by name or by style (serif, mono, sans), or Noto by style
 * when the text isn't in WinAnsi; in the line's weight and slant.
 */

/** A font name as a family key: "ABCDEF+TimesNewRomanPS-BoldItalicMT" → "timesnewroman". */
export function familyKey(name: string): string {
  return name
    .replace(/^[A-Z]{6}\+/, '')
    .replace(/[,-].*$/, '')
    .replace(/(PS)?MT$/, '')
    .replace(/PS$/, '')
    .replace(/(Bold|Italic|Oblique|Regular|Medium|Light|Semibold|Black)+$/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase()
}

/** PDF names of the standard 14's families (and the fonts they stand in for). */
const STANDARD_ALIASES: Readonly<Record<string, string>> = {
  helvetica: 'Helvetica',
  arial: 'Helvetica',
  times: 'Times',
  timesnewroman: 'Times',
  timesroman: 'Times',
  courier: 'Courier',
  couriernew: 'Courier'
}

export interface FontMatch {
  readonly family: FontFamily
  readonly font: FontRef
  /** Matched by name (not only by style). */
  readonly byName: boolean
}

const winAnsi = (text: string): boolean => Array.from(text).every((ch) => winAnsiByte(ch) !== null)

/** The fonts to try for `line`, best first (the editor falls to the next when one can't show the text). */
export function fontCandidates(
  line: Pick<TextLineInfo, 'font'>,
  system: readonly FontFamily[],
  text: string
): FontMatch[] {
  const { bold, italic, serif, mono } = line.font
  const key = familyKey(line.font.name)
  const out: FontMatch[] = []
  const add = (f: FontFamily | undefined, byName: boolean): void => {
    if (!f || out.some((m) => m.family.name === f.name)) return
    out.push({ family: f, font: familyStyle(f, bold, italic), byName })
  }
  const named = (list: readonly FontFamily[]): FontFamily | undefined =>
    list.find((f) => familyKey(f.name) === key && key !== '')
  add(named(BUNDLED_FAMILIES), true)
  add(named(system), true)
  const alias = STANDARD_ALIASES[key]
  if (alias && winAnsi(text))
    add(
      STANDARD_FAMILIES.find((f) => f.name === alias),
      true
    )
  const noto = BUNDLED_FAMILIES.find(
    (f) => f.name === (mono ? 'Noto Sans Mono' : serif ? 'Noto Serif' : 'Noto Sans')
  )
  const std = STANDARD_FAMILIES.find((f) => f.name === (mono ? 'Courier' : serif ? 'Times' : 'Helvetica'))
  if (winAnsi(text)) add(std, false)
  add(noto, false)
  // Last: Noto Sans, the widest coverage PaperTidy ships.
  add(
    BUNDLED_FAMILIES.find((f) => f.name === 'Noto Sans'),
    false
  )
  return out
}

/**
 * The characters of `text` a line's own font can't show in place (each
 * once); a space always can (a gap stands in when the font has none).
 */
export function missingInPlace(chars: ReadonlySet<string> | string, text: string): string[] {
  const has =
    typeof chars === 'string' ? (ch: string): boolean => chars.includes(ch) : (ch: string) => chars.has(ch)
  const out: string[] = []
  for (const ch of text) if (ch !== ' ' && !has(ch) && !out.includes(ch)) out.push(ch)
  return out
}
