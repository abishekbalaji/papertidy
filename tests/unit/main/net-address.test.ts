import { describe, expect, it } from 'vitest'
import { allowedFromPage, isPrivateHost } from '../../../src/main/security/net-address'

// Web Page to PDF (security check, 2026-11): a page on the internet can't
// reach this computer or the local network.

const host = (url: string): string => new URL(url).hostname

describe('private addresses', () => {
  it('this computer, the local network and the names for them', () => {
    for (const url of [
      'http://localhost:3000/',
      'http://dev.localhost/',
      'http://printer.local/',
      'http://127.0.0.1/',
      'http://127.1.2.3/',
      'http://0.0.0.0:8080/',
      'http://10.0.0.5/',
      'http://172.16.0.1/',
      'http://172.31.255.255/',
      'http://192.168.1.1/admin',
      'http://169.254.169.254/latest/meta-data',
      'http://100.64.0.1/',
      'http://[::1]/',
      'http://[fd12:3456::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
      // Numeric forms the URL parser turns into 127.0.0.1.
      'http://2130706433/',
      'http://0x7f000001/'
    ])
      expect(isPrivateHost(host(url)), url).toBe(true)
  })

  it('the internet', () => {
    for (const url of [
      'https://example.com/',
      'http://8.8.8.8/',
      'http://172.32.0.1/',
      'http://192.169.0.1/',
      'http://[2001:4860:4860::8888]/',
      'http://[::ffff:8.8.8.8]/',
      'https://localhost.example.com/'
    ])
      expect(isPrivateHost(host(url)), url).toBe(false)
  })

  it('a page on the internet may not reach private addresses; one the user typed locally may', () => {
    expect(allowedFromPage('https://example.com/', 'https://cdn.example.net/a.js')).toBe(true)
    expect(allowedFromPage('https://example.com/', 'http://192.168.1.1/admin')).toBe(false)
    expect(allowedFromPage('https://example.com/', 'http://localhost:8080/')).toBe(false)
    expect(allowedFromPage('http://localhost:3000/', 'http://localhost:3000/app.js')).toBe(true)
    expect(allowedFromPage('http://192.168.1.20/report', 'https://fonts.example.com/f.woff2')).toBe(true)
    expect(allowedFromPage('not a url', 'https://example.com/')).toBe(false)
  })
})
