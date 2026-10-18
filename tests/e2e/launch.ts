import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication } from '@playwright/test'

export interface LaunchOptions {
  /** Reuse a userData folder (e.g. to test persistence across restarts). */
  readonly userDataDir?: string
  readonly args?: readonly string[]
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

/**
 * Launches the built app (out/main) with its own userData folder, so tests
 * don't share settings or collide on the single-instance lock.
 */
export async function launchApp(opts: LaunchOptions = {}): Promise<ElectronApplication> {
  const userData = opts.userDataDir ?? makeTempDir('folio-e2e-')
  return electron.launch({
    args: ['.', `--user-data-dir=${userData}`, '--folio-test-hooks', ...(opts.args ?? [])],
    env: { ...process.env, NODE_ENV: 'test' }
  })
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
