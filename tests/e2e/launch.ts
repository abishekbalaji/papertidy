import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication } from '@playwright/test'

/**
 * Launches the built app (out/main) with a throwaway userData folder, so tests
 * don't share settings or collide on the single-instance lock.
 */
export async function launchApp(extraArgs: string[] = []): Promise<ElectronApplication> {
  const userData = mkdtempSync(join(tmpdir(), 'folio-e2e-'))
  return electron.launch({
    args: ['.', `--user-data-dir=${userData}`, ...extraArgs],
    env: { ...process.env, NODE_ENV: 'test' }
  })
}
