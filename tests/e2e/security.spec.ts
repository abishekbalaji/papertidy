import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { PROD_CSP } from '../../src/main/security/security-policy'
import { launchApp } from './launch'

let app: ElectronApplication
let win: Page

test.beforeAll(async () => {
  app = await launchApp()
  win = await app.firstWindow()
  await expect(win.getByTestId('app-title')).toBeVisible()
})

test.afterAll(async () => {
  await app.close()
})

test('renderer is served from the app origin', () => {
  expect(win.url()).toBe('papertidy://app/index.html')
})

test('renderer has no Node access', { tag: '@smoke' }, async () => {
  const result = await win.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>)['require'],
    process: typeof (globalThis as Record<string, unknown>)['process'],
    bridge: Object.keys(window.papertidy).sort()
  }))
  expect(result).toEqual({
    require: 'undefined',
    process: 'undefined',
    bridge: [
      'actions',
      'app',
      'batch',
      'clipboard',
      'content',
      'convert',
      'dialog',
      'files',
      'fonts',
      'identities',
      'menu',
      'ocr',
      'onMenuCommand',
      'platform',
      'print',
      'recent',
      'recovery',
      'settings',
      'shell',
      'signatures',
      'signing',
      'snapshots',
      'stamps',
      'testHooks',
      'viewState',
      'watch',
      'window'
    ]
  })
})

// Playwright's evaluate() runs over CDP, which Chromium exempts from the page's
// eval restrictions, so eval blocking can't be observed from here. Instead we
// assert the exact header the app serves (unit-tested in security.test.ts) and
// that it is enforced (an injected inline script does not run).
test('strict CSP is served and enforced', { tag: '@smoke' }, async () => {
  const result = await win.evaluate(async () => {
    const res = await fetch(location.href)
    const marker = '__inlineRan'
    const s = document.createElement('script')
    s.textContent = `window.${marker} = true`
    document.body.appendChild(s)
    return {
      csp: res.headers.get('content-security-policy'),
      inlineRan: (window as unknown as Record<string, unknown>)[marker] === true
    }
  })
  expect(result).toEqual({ csp: PROD_CSP, inlineRan: false })
})

test('window.open is denied', async () => {
  const opened = await win.evaluate(() => window.open('https://example.com') === null)
  expect(opened).toBe(true)
  expect(app.windows()).toHaveLength(1)
})

test('navigation away from the app is blocked', async () => {
  await win.evaluate(() => {
    window.location.href = 'https://example.com/'
  })
  await win.waitForTimeout(500)
  expect(win.url()).toBe('papertidy://app/index.html')
})

test('remote network requests are cancelled', async () => {
  const outcome = await win.evaluate(async () => {
    try {
      await fetch('https://example.com/')
      return 'reached'
    } catch {
      return 'blocked'
    }
  })
  expect(outcome).toBe('blocked')
})

test('permission requests are denied', async () => {
  const state = await win.evaluate(async () => {
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true })
      return 'granted'
    } catch {
      return 'denied'
    }
  })
  expect(state).toBe('denied')
})
