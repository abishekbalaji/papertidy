/**
 * Search & Redact (M10): patterns, the editable presets, and the checks
 * that keep loose patterns honest (card numbers pass Luhn, phone numbers
 * have 7 to 15 digits).
 */

/** A check a match must also pass. */
export type PatternCheck = 'luhn' | 'phone'

/** A named pattern; the list is editable (settings). */
export interface PatternPreset {
  readonly id: string
  readonly name: string
  /** A JavaScript regular expression, without slashes. */
  readonly pattern: string
  readonly caseSensitive: boolean
  readonly check?: PatternCheck
}

const MONTHS =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?'

export const DEFAULT_PRESETS: readonly PatternPreset[] = [
  {
    id: 'email',
    name: 'Email addresses',
    pattern: String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}`,
    caseSensitive: false
  },
  {
    id: 'phone',
    name: 'Phone numbers',
    pattern: String.raw`(?<![\w+])(?:\+\d{1,3}[ .-]?)?(?:\(\d{1,5}\)[ .-]?)?\d{2,5}(?:[ .-]\d{2,5}){1,4}(?!\w)`,
    caseSensitive: false,
    check: 'phone'
  },
  {
    id: 'url',
    name: 'Web addresses',
    pattern: String.raw`\b(?:https?://|www\.)[^\s<>"']*[^\s<>"'.,;:!?)\]]`,
    caseSensitive: false
  },
  {
    id: 'card',
    name: 'Card numbers',
    pattern: String.raw`(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)`,
    caseSensitive: false,
    check: 'luhn'
  },
  {
    id: 'date',
    name: 'Dates',
    pattern: `\\b(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+\\d{4}|(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})\\b`,
    caseSensitive: false
  },
  {
    id: 'us-ssn',
    name: 'US Social Security numbers',
    pattern: String.raw`\b\d{3}-\d{2}-\d{4}\b`,
    caseSensitive: false
  },
  {
    id: 'uk-nino',
    name: 'UK National Insurance numbers',
    pattern: String.raw`\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b`,
    caseSensitive: false
  }
]

export const MAX_PRESETS = 50

/** The Luhn check-digit test (card numbers). */
export function luhn(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

export function passesCheck(text: string, check: PatternCheck | undefined): boolean {
  if (!check) return true
  const digits = text.replace(/\D/g, '')
  if (check === 'luhn') return digits.length >= 13 && digits.length <= 19 && luhn(digits)
  return digits.length >= 7 && digits.length <= 15
}

/** A search for the engine: a regular expression (source and flags) and its check. */
export interface PatternSpec {
  readonly source: string
  readonly flags: string
  readonly check?: PatternCheck
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A typed term (or a regular expression) as a pattern. Spaces in a term match any run of white space. */
export function termPattern(
  term: string,
  opts: { readonly caseSensitive: boolean; readonly wholeWord: boolean; readonly regex: boolean }
): PatternSpec {
  let source = opts.regex ? term : escapeRegExp(term.trim()).replace(/\s+/g, '\\s+')
  // Whole words: no letter or digit right before or after (any script).
  if (opts.wholeWord) source = `(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`
  return { source, flags: opts.caseSensitive ? 'u' : 'iu' }
}

export function presetPattern(p: PatternPreset): PatternSpec {
  return { source: p.pattern, flags: p.caseSensitive ? 'u' : 'iu', ...(p.check ? { check: p.check } : {}) }
}

/** Why a pattern can't be used (readable), or null. A pattern matching empty text can't be used either. */
export function patternProblem(spec: PatternSpec): string | null {
  if (spec.source.length === 0) return 'The pattern is empty.'
  if (spec.source.length > 2000) return 'The pattern is too long.'
  let re: RegExp
  try {
    re = new RegExp(spec.source, spec.flags)
  } catch (e) {
    const why = e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : ''
    return `That isn’t a valid pattern: ${why}`
  }
  if (re.test('')) return 'The pattern matches empty text.'
  return null
}

/** Presets from settings or the renderer: only well-formed ones survive; null if it isn't a list. */
export function sanitizePresets(raw: unknown): PatternPreset[] | null {
  if (!Array.isArray(raw)) return null
  const out: PatternPreset[] = []
  for (const r of raw.slice(0, MAX_PRESETS)) {
    if (r === null || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const id = o['id']
    const name = o['name']
    const pattern = o['pattern']
    if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id)) continue
    if (typeof name !== 'string' || !name.trim() || name.length > 80) continue
    if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > 2000) continue
    const check = o['check'] === 'luhn' || o['check'] === 'phone' ? o['check'] : undefined
    out.push({
      id,
      name: name.trim(),
      pattern,
      caseSensitive: o['caseSensitive'] === true,
      ...(check ? { check } : {})
    })
  }
  return out
}

/** A hit: where, what, and its context. */
export interface PatternHit {
  readonly page: number
  /** Which of the searched patterns found it. */
  readonly pattern: number
  readonly text: string
  /** One quad per line (page space), as marks take them. */
  readonly quads: readonly (readonly number[])[]
  readonly before: string
  readonly after: string
}

/** How many hits one search returns at most. */
export const MAX_HITS = 5000
