import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveAppPath } from '../../../src/main/app/app-path'
import {
  PROD_CSP,
  SECURE_WEB_PREFERENCES,
  devCsp,
  isAllowedRequest
} from '../../../src/main/security/security-policy'

const root = resolve('/srv/renderer')

describe('resolveAppPath', () => {
  it('maps app URLs into the root', () => {
    expect(resolveAppPath(root, 'papertidy://app/index.html')).toBe(join(root, 'index.html'))
    expect(resolveAppPath(root, 'papertidy://app/assets/a.js')).toBe(join(root, 'assets', 'a.js'))
    expect(resolveAppPath(root, 'papertidy://app/')).toBe(join(root, 'index.html'))
  })

  it('dot segments are normalized by the URL parser and stay inside the root', () => {
    expect(resolveAppPath(root, 'papertidy://app/../secret.txt')).toBe(join(root, 'secret.txt'))
    expect(resolveAppPath(root, 'papertidy://app/%2e%2e/secret.txt')).toBe(join(root, 'secret.txt'))
  })

  it('decodes percent-encoding', () => {
    expect(resolveAppPath(root, 'papertidy://app/a%20b.js')).toBe(join(root, 'a b.js'))
  })

  it.each([
    'papertidy://app/assets/%2e%2e%2f%2e%2e%2fsecret.txt',
    'papertidy://app/..%5c..%5csecret.txt',
    'papertidy://app/a%00.js',
    'papertidy://other/index.html',
    'file:///srv/renderer/index.html',
    'https://app/index.html',
    'papertidy://app/%E0%A4%A',
    'not a url'
  ])('rejects %s', (url) => {
    expect(resolveAppPath(root, url)).toBeNull()
  })
})

describe('isAllowedRequest', () => {
  it('allows only the app origin when packaged', () => {
    expect(isAllowedRequest('papertidy://app/assets/x.wasm', undefined)).toBe(true)
    expect(isAllowedRequest('https://example.com/', undefined)).toBe(false)
    expect(isAllowedRequest('http://localhost:5173/', undefined)).toBe(false)
    expect(isAllowedRequest('wss://example.com/', undefined)).toBe(false)
  })

  it('allows the dev server (http + ws) in dev only', () => {
    const dev = 'http://localhost:5173'
    expect(isAllowedRequest('http://localhost:5173/src/main.tsx', dev)).toBe(true)
    expect(isAllowedRequest('ws://localhost:5173/', dev)).toBe(true)
    expect(isAllowedRequest('http://localhost:5174/', dev)).toBe(false)
    expect(isAllowedRequest('https://cdn.example.com/x.js', dev)).toBe(false)
  })
})

describe('CSP', () => {
  it('production CSP never allows eval or remote origins', () => {
    expect(PROD_CSP).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(PROD_CSP).not.toContain("'unsafe-eval'")
    expect(PROD_CSP).not.toMatch(/script-src[^;]*'unsafe-inline'/)
    expect(PROD_CSP).not.toMatch(/https?:/)
  })

  it('dev CSP only adds the dev websocket and inline preamble', () => {
    const csp = devCsp('http://localhost:5173')
    expect(csp).toContain("connect-src 'self' ws://localhost:5173")
    expect(csp).not.toContain("'unsafe-eval'")
  })
})

describe('SECURE_WEB_PREFERENCES', () => {
  it('keeps the rule 8 baseline', () => {
    expect(SECURE_WEB_PREFERENCES).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false
    })
  })
})
