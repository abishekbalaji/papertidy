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

/** Chromium's own remote control, over a port or a pipe, stays off in what ships. Call before ready. */
export function refuseRemoteDebugging(): void {
  if (underTest) return
  for (const s of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address'])
    app.commandLine.removeSwitch(s)
}
