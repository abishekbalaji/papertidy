import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRESETS,
  luhn,
  passesCheck,
  patternProblem,
  presetPattern,
  sanitizePresets,
  termPattern
} from '../../../src/shared/redaction/redact-patterns'

const preset = (id: string) => {
  const p = DEFAULT_PRESETS.find((x) => x.id === id)
  if (!p) throw new Error(id)
  return p
}

/** What a preset finds in `text`, after its check. */
function find(id: string, text: string): string[] {
  const p = preset(id)
  const spec = presetPattern(p)
  return [...text.matchAll(new RegExp(spec.source, `${spec.flags}g`))]
    .map((m) => m[0])
    .filter((m) => passesCheck(m, spec.check))
}

describe('Search & Redact presets', () => {
  it('every preset is a valid pattern that matches no empty text', () => {
    for (const p of DEFAULT_PRESETS) expect(patternProblem(presetPattern(p)), p.id).toBeNull()
  })

  it('emails', () => {
    expect(find('email', 'Write to ada.lovelace+notes@example.co.uk or bob@site.org.')).toEqual([
      'ada.lovelace+notes@example.co.uk',
      'bob@site.org'
    ])
    expect(find('email', 'not an email: user@localhost, @example.com')).toEqual([])
  })

  it('phone numbers: 7 to 15 digits, with the usual separators', () => {
    expect(find('phone', 'Call +44 20 7946 0958 or (555) 123-4567, ext 12.')).toEqual([
      '+44 20 7946 0958',
      '(555) 123-4567'
    ])
    expect(find('phone', 'Version 1.2 of 2024, page 12-14')).toEqual([])
  })

  it('web addresses, without trailing punctuation', () => {
    expect(find('url', 'See https://example.com/a?b=1. Or www.papertidy.app, then (http://x.org).')).toEqual([
      'https://example.com/a?b=1',
      'www.papertidy.app',
      'http://x.org'
    ])
  })

  it('card numbers pass Luhn', () => {
    expect(find('card', 'Visa 4111 1111 1111 1111, bad 4111 1111 1111 1112, Amex 3782-822463-10005')).toEqual(
      ['4111 1111 1111 1111', '3782-822463-10005']
    )
    expect(luhn('79927398713')).toBe(true)
    expect(luhn('79927398710')).toBe(false)
  })

  it('dates in common forms', () => {
    expect(find('date', 'On 2026-10-26, 26/10/2026, 3 March 2025, Oct 26, 2026 and 1st Jan. 2020.')).toEqual([
      '2026-10-26',
      '26/10/2026',
      '3 March 2025',
      'Oct 26, 2026',
      '1st Jan. 2020'
    ])
  })

  it('ID numbers', () => {
    expect(find('us-ssn', 'SSN 123-45-6789 and 1234-56-789')).toEqual(['123-45-6789'])
    expect(find('uk-nino', 'NI JG 12 34 56 C, AB123456D, DQ123456A')).toEqual(['JG 12 34 56 C', 'AB123456D'])
  })
})

describe('typed terms', () => {
  it('are matched literally, spaces matching any white space, case-insensitive unless asked', () => {
    const t = termPattern('a.b (c)', { caseSensitive: false, wholeWord: false, regex: false })
    const re = new RegExp(t.source, `${t.flags}g`)
    expect('x A.B   (C) y a-b (c)'.match(re)).toEqual(['A.B   (C)'])
  })

  it('whole words: not inside a longer word, in any script', () => {
    const t = termPattern('Ana', { caseSensitive: true, wholeWord: true, regex: false })
    const re = new RegExp(t.source, `${t.flags}g`)
    expect('Ana, Anatolia, Banana, Ana.'.match(re)).toEqual(['Ana', 'Ana'])
    const g = termPattern('Ωμέγα', { caseSensitive: false, wholeWord: true, regex: false })
    expect('Ωμέγα Ωμέγαα'.match(new RegExp(g.source, `${g.flags}g`))).toEqual(['Ωμέγα'])
  })

  it('regular expressions are checked: invalid, or matching nothing, is refused with a reason', () => {
    expect(patternProblem({ source: 'a(b', flags: 'u' })).toMatch(/valid pattern/)
    expect(patternProblem({ source: 'x*', flags: 'u' })).toBe('The pattern matches empty text.')
    expect(patternProblem({ source: '', flags: 'u' })).toBe('The pattern is empty.')
    expect(patternProblem({ source: 'ab+', flags: 'u' })).toBeNull()
  })
})

describe('stored presets', () => {
  it('keep only well-formed entries', () => {
    expect(
      sanitizePresets([
        { id: 'mine', name: ' Employee ID ', pattern: 'EMP-\\d{6}', caseSensitive: true },
        { id: 'bad id!', name: 'x', pattern: 'x' },
        { id: 'empty', name: 'Empty', pattern: '' },
        { id: 'card', name: 'Cards', pattern: '\\d+', check: 'luhn' },
        'junk'
      ])
    ).toEqual([
      { id: 'mine', name: 'Employee ID', pattern: 'EMP-\\d{6}', caseSensitive: true },
      { id: 'card', name: 'Cards', pattern: '\\d+', caseSensitive: false, check: 'luhn' }
    ])
    expect(sanitizePresets('nope')).toBeNull()
  })
})
