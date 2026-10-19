import { describe, expect, it } from 'vitest'
import { openableExternalUrl } from '../../../src/shared/constants'

describe('openableExternalUrl', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['http://example.com', 'http://example.com/'],
    ['  HTTPS://Example.com/x  ', 'https://example.com/x'],
    ['mailto:someone@example.com', 'mailto:someone@example.com']
  ])('allows %s', (raw, normalized) => {
    expect(openableExternalUrl(raw)).toBe(normalized)
  })

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox',
    'smb://server/share',
    'ms-settings:privacy',
    'https://',
    'mailto:',
    '#page=2',
    'relative/path',
    '',
    'https://exa\u0000mple.com'
  ])('refuses %j', (raw) => {
    expect(openableExternalUrl(raw)).toBeNull()
  })
})
