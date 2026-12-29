import inspector from 'node:inspector'
import { app } from 'electron'

/**
 * Whether test switches may work (D-048): the test-hooks flag, PAPERTIDY_SOFFICE
 * and PAPERTIDY_E2E_PRINT. From source, yes. In a package only with Node's
 * inspector attached, as Playwright does; what ships can't be inspected (a
 * fuse in electron-builder.yml), so there they do nothing. The packaged
 * tests run a copy with that one fuse on (scripts/e2e-packaged.ts).
 */
export const underTest = !app.isPackaged || inspector.url() !== undefined

/**
 * Playwright holds an app back until it has attached, but only when it starts it
 * from source. A package runs on, and about one start in five on a busy machine left
 * Playwright waiting for ever while the app was up (D-052). So a package under test
 * holds itself back, until Playwright calls this at the end of attaching. Call before ready.
 */
export function testToolAttached(testHooks: boolean): Promise<void> {
  if (!testHooks || !app.isPackaged) return Promise.resolve()
  return new Promise((resolve) => {
    ;(globalThis as { __playwright_run?: () => void }).__playwright_run = resolve
  })
}

/** Chromium's own remote control, over a port or a pipe, stays off in what ships. Call before ready. */
export function refuseRemoteDebugging(): void {
  if (underTest) return
  for (const s of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address'])
    app.commandLine.removeSwitch(s)
}
