import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test'

export interface LaunchOptions {
  /** Reuse a userData folder (e.g. to test persistence across restarts). */
  readonly userDataDir?: string
  readonly args?: readonly string[]
  /** Extra environment variables for the app (e.g. PAPERTIDY_SOFFICE). */
  readonly env?: Readonly<Record<string, string>>
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/** Set by `pnpm test:e2e:packaged`: run against the packaged executable instead of out/. */
export const PACKAGED_APP = process.env['PAPERTIDY_APP_PATH']

/** How to start another copy of the app outside Playwright (second-instance test). */
export function appCommand(args: readonly string[]): { command: string; args: string[] } {
  if (PACKAGED_APP) return { command: PACKAGED_APP, args: [...args] }
  const electronPath = createRequire(__filename)('electron') as unknown as string
  return { command: electronPath, args: ['.', ...args] }
}

/**
 * Launches the app with its own userData folder, so tests don't share
 * settings or collide on the single-instance lock. Native message boxes
 * answer "Don't Save" (see stubMessageBox).
 */
export async function launchApp(opts: LaunchOptions = {}): Promise<ElectronApplication> {
  const userData = opts.userDataDir ?? makeTempDir('papertidy-e2e-')
  const args = [`--user-data-dir=${userData}`, '--papertidy-test-hooks', ...(opts.args ?? [])]
  const app = await electron.launch({
    ...(PACKAGED_APP ? { executablePath: PACKAGED_APP, args } : { args: ['.', ...args] }),
    env: { ...process.env, NODE_ENV: 'test', ...opts.env }
  })
  // Closing a test app with unsaved edits must never wait on a real dialog:
  // answer "Don't Save" unless a test stubs another answer.
  await stubMessageBox(app, 1)
  // Opt-in, for machines where another program holds the system clipboard
  // (Windows: OpenClipboard fails): main gets an in-memory clipboard. The
  // copy path through the renderer and IPC is unchanged.
  if (process.env['PAPERTIDY_E2E_FAKE_CLIPBOARD'] === '1') {
    await app.evaluate(({ clipboard }) => {
      let text = ''
      clipboard.writeText = (t: string) => {
        text = t
        return Promise.resolve()
      }
      clipboard.readText = () => Promise.resolve(text)
    })
  }
  return app
}

/** Makes the next native open/save dialog in main return `paths` without showing UI. */
export async function stubDialogs(
  app: ElectronApplication,
  stub: { open?: readonly string[]; save?: string }
): Promise<void> {
  await app.evaluate(({ dialog }, s) => {
    if (s.open) {
      const paths = [...s.open]
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: paths })
    }
    if (s.save) {
      const filePath = s.save
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath })
    }
  }, stub)
}

/**
 * Answers native message boxes in main with button `response` (0 = first),
 * and records each box's message and detail for the test to read.
 */
export async function stubMessageBox(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, r) => {
    const g = globalThis as { __papertidyMessages?: string[] }
    g.__papertidyMessages ??= []
    const record = (...args: unknown[]): Promise<Electron.MessageBoxReturnValue> => {
      const opts = args.find((a) => a !== null && typeof a === 'object' && 'message' in a) as
        Electron.MessageBoxOptions | undefined
      g.__papertidyMessages?.push(`${opts?.message ?? ''}\n${opts?.detail ?? ''}`)
      return Promise.resolve({ response: r, checkboxChecked: false })
    }
    dialog.showMessageBox = record
  }, response)
}

/** The message boxes shown so far (see stubMessageBox). */
export async function shownMessages(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => [
    ...((globalThis as { __papertidyMessages?: string[] }).__papertidyMessages ?? [])
  ])
}

/**
 * Opens View > Comment Toolbar and waits until the page has re-fitted to the
 * narrower viewer (the properties panel opens with it), so page coordinates
 * computed afterwards are stable.
 */
export async function openCommentToolbar(app: ElectronApplication, win: Page, docId: string): Promise<void> {
  await app.evaluate(({ Menu }) => {
    ;(Menu.getApplicationMenu()?.getMenuItemById('view-comment-toolbar')?.click as () => void)()
  })
  await expect(win.getByTestId('comment-toolbar')).toBeVisible()
  await expect(win.getByTestId('properties-panel')).toBeVisible()
  let last = -1
  await expect
    .poll(async () => {
      const z = (await win.evaluate((id) => window.__papertidyTest?.viewer(id)?.zoom, docId)) ?? -1
      const still = z === last
      last = z
      return still
    })
    .toBe(true)
}
