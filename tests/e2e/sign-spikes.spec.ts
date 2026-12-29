import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, PACKAGED_APP } from './launch'

// M7 in-app spikes: S32 (safeStorage for the signature library) and S33
// (bundled handwriting fonts under the strict CSP). Run on the built app and
// on the packaged one (PAPERTIDY_APP_PATH).

let app: ElectronApplication
let win: Page
const consoleLines: string[] = []

test.beforeAll(async () => {
  app = await launchApp()
  win = await app.firstWindow()
  win.on('console', (m) => consoleLines.push(m.text()))
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
})

test.afterAll(async () => {
  await app.close()
})

test('S32: safeStorage encrypts and decrypts in the main process', async () => {
  const r = await app.evaluate(async ({ safeStorage }) => {
    const available = await safeStorage.isAsyncEncryptionAvailable()
    if (!available) return { available, roundTrip: false, differs: false, opensOld: false }
    const plain = 'signature library index ✓'
    const sealed = await safeStorage.encryptStringAsync(plain)
    // Sealed by PaperTidy before D-048, with the calls Electron 46 removes.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- making old data is the point
    const old = safeStorage.encryptString(plain)
    return {
      available,
      roundTrip: (await safeStorage.decryptStringAsync(sealed)).result === plain,
      differs: !sealed.toString('latin1').includes('signature'),
      opensOld: (await safeStorage.decryptStringAsync(old)).result === plain
    }
  })
  console.log(`[S32:${PACKAGED_APP ? 'packaged' : 'built'}]`, JSON.stringify(r))
  // Windows (DPAPI) and macOS (Keychain) always have it; Linux may not (the library then says so).
  if (process.platform !== 'linux')
    expect(r).toEqual({ available: true, roundTrip: true, differs: true, opensOld: true })
})

test('S33: the three handwriting fonts load from the app under the CSP and draw a name', async () => {
  const sizes: Record<string, { width: number; height: number; bytes: number; ink: number }> = {}
  for (const font of ['dancing', 'vibes', 'caveat'] as const) {
    sizes[font] = await win.evaluate((f) => {
      const hooks = window.__papertidyTest
      if (!hooks) throw new Error('no hooks')
      return hooks.typedSignature('Grace Hopper', f)
    }, font)
  }
  const faces = await win.evaluate(() =>
    [...document.fonts]
      .filter((f) => f.family.includes('PaperTidy'))
      .map((f) => `${f.family.replace(/"/g, '')}:${f.status}`)
  )
  console.log(`[S33:${PACKAGED_APP ? 'packaged' : 'built'}]`, JSON.stringify({ sizes, faces }))
  expect(faces.sort()).toEqual([
    'PaperTidy Caveat:loaded',
    'PaperTidy Dancing Script:loaded',
    'PaperTidy Great Vibes:loaded'
  ])
  for (const s of Object.values(sizes)) {
    // 36 pt at 4× is about 144 px high; a name is wider than it is high.
    expect(s.height).toBeGreaterThan(100)
    expect(s.width).toBeGreaterThan(s.height * 2)
    expect(s.ink).toBeGreaterThan(5000)
  }
  // Each font draws differently: the fallback would give the same width three times.
  expect(new Set(Object.values(sizes).map((s) => s.width)).size).toBe(3)
  expect(consoleLines.filter((l) => /Content Security Policy|did not load/.test(l))).toEqual([])
})
