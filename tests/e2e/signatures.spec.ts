import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, makeTempDir } from './launch'

// The signature library (M7): stored in userData/signatures, sealed with the
// OS keychain by default, and there again after a restart.

let app: ElectronApplication
let win: Page

test.afterEach(async () => {
  await app.close().catch(() => undefined)
})

async function start(userData: string): Promise<void> {
  app = await launchApp({ userDataDir: userData })
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
}

const files = (userData: string): string => {
  const dir = join(userData, 'signatures')
  return readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n')
}

/** A 1×1 transparent PNG. */
const PNG = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
  0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d,
  0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
]

test('signatures and initials persist across restarts, encrypted on disk', async () => {
  const userData = makeTempDir('papertidy-sig-')
  await start(userData)
  const ids = await win.evaluate(async (png) => {
    const a = await window.papertidy.signatures.add('signature', 'draw', {
      type: 'strokes',
      width: 200,
      height: 60,
      strokes: [
        [
          [10, 30],
          [60, 50],
          [190, 10]
        ]
      ],
      color: [0, 0, 0.5],
      lineWidth: 2
    })
    const b = await window.papertidy.signatures.add('initials', 'type', {
      type: 'image',
      width: 1,
      height: 1,
      png: new Uint8Array(png)
    })
    return [a.id, b.id]
  }, PNG)
  const lib = await win.evaluate(() => window.papertidy.signatures.list())
  expect(lib.entries.map((e) => e.kind)).toEqual(['signature', 'initials'])
  if (process.platform !== 'linux') {
    expect(lib.encrypted).toBe(true)
    const disk = files(userData)
    expect(disk).toContain('FOLIOSIG1 sealed')
    expect(disk).not.toContain('strokes')
  }
  await app.close()

  await start(userData)
  const again = await win.evaluate(() => window.papertidy.signatures.list())
  expect(again.entries.map((e) => e.id)).toEqual(ids)
  const drawn = await win.evaluate((id) => window.papertidy.signatures.read(id), ids[0] ?? '')
  expect(drawn).toMatchObject({ type: 'strokes', width: 200, lineWidth: 2 })
  const typed = await win.evaluate(async (id) => {
    const p = await window.papertidy.signatures.read(id)
    return p.type === 'image' ? [...p.png] : []
  }, ids[1] ?? '')
  expect(typed).toEqual(PNG)
  await win.evaluate((id) => window.papertidy.signatures.remove(id), ids[0] ?? '')
  expect((await win.evaluate(() => window.papertidy.signatures.list())).entries.map((e) => e.id)).toEqual([
    ids[1]
  ])
})

test('the main process refuses bad signatures', async () => {
  await start(makeTempDir('papertidy-sig-'))
  const errors = await win.evaluate(async () => {
    const tries: (() => Promise<unknown>)[] = [
      // @ts-expect-error: a kind that doesn't exist
      () => window.papertidy.signatures.add('stamp', 'draw', { type: 'strokes' }),
      () =>
        window.papertidy.signatures.add('signature', 'image', {
          type: 'image',
          width: 10,
          height: 10,
          png: new Uint8Array([1, 2, 3])
        }),
      () => window.papertidy.signatures.read('../settings')
    ]
    const out: boolean[] = []
    for (const t of tries)
      out.push(
        await t().then(
          () => false,
          () => true
        )
      )
    return out
  })
  expect(errors).toEqual([true, true, true])
  expect((await win.evaluate(() => window.papertidy.signatures.list())).entries).toEqual([])
})

test('Preferences turns encryption off and on; the files follow', async () => {
  test.skip(process.platform === 'linux', 'Linux may have no keychain')
  const userData = makeTempDir('papertidy-sig-')
  await start(userData)
  await win.evaluate(() =>
    window.papertidy.signatures.add('signature', 'draw', {
      type: 'strokes',
      width: 100,
      height: 40,
      strokes: [
        [
          [5, 5],
          [95, 35]
        ]
      ],
      color: [0],
      lineWidth: 1
    })
  )
  const prefs = async (): Promise<void> => {
    await app.evaluate(({ Menu }) => {
      ;(Menu.getApplicationMenu()?.getMenuItemById('edit-preferences')?.click as () => void)()
    })
    await expect(win.getByTestId('preferences-dialog')).toBeVisible()
  }
  await prefs()
  const box = win.getByTestId('pref-encrypt-signatures')
  await expect(box).toBeChecked()
  await box.uncheck()
  await win.getByTestId('pref-save').click()
  await expect.poll(() => files(userData)).not.toContain('FOLIOSIG1 sealed')
  expect(files(userData)).toContain('"strokes"')
  await prefs()
  await expect(box).not.toBeChecked()
  await box.check()
  await win.getByTestId('pref-save').click()
  await expect.poll(() => files(userData)).not.toContain('FOLIOSIG1 plain')
  expect((await win.evaluate(() => window.papertidy.signatures.list())).entries).toHaveLength(1)
})
