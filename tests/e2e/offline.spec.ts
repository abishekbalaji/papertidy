import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// Rule 7: PaperTidy contacts nobody. Chromium's own log of everything the
// network stack did, from the first moment of the process to its end, while a
// document is opened, searched and edited.

/** Hosts asked for or looked up, and any search for a proxy, by the log. */
function activity(log: string): { hosts: string[]; proxySearch: string[] } {
  const { constants, events } = JSON.parse(log) as {
    constants: { logEventTypes: Record<string, number> }
    events: { type: number; params?: { url?: string; host?: string } }[]
  }
  const names = new Map(Object.entries(constants.logEventTypes).map(([name, type]) => [type, name]))
  expect(names.size).toBeGreaterThan(100)
  // Written as "wpad:80", "http://127.0.0.1:9" or a whole address, depending on the event.
  const hosts = events.flatMap(({ params }) => {
    const host = params?.host ?? (/^(https?|wss?):/i.test(params?.url ?? '') ? params?.url : undefined)
    return host ? [new URL(host.includes('://') ? host : `http://${host}`).hostname] : []
  })
  const proxySearch = events
    .map((e) => names.get(e.type) ?? '')
    .filter((n) => /^(WPAD_|PAC_FILE_DECIDER)/.test(n))
  return { hosts: [...new Set(hosts)], proxySearch: [...new Set(proxySearch)] }
}

// Set to find its proxy by itself, as Windows is by default, a PC has Chromium ask
// the local network for "wpad" as soon as it starts, unless told not to (D-052). The
// switch asks for the same on any machine, but only once something makes a request.
for (const [name, extra] of [
  ['with this machine’s proxy settings', []],
  ['told to look for a proxy', ['--proxy-auto-detect']]
] as const)
  test(
    `no network request and no host looked up, from start to quit: ${name}`,
    { tag: '@smoke' },
    async () => {
      const log = join(makeTempDir('papertidy-e2e-offline-'), 'net.json')
      const app = await launchApp({
        args: [`--log-net-log=${log}`, ...extra, fixture('forms').path, fixture('simple').path]
      })
      try {
        const win = await app.firstWindow()
        await expect(win.getByTestId('tab')).toHaveCount(2)
        await expect(win.getByTestId('page-indicator')).toBeVisible()
        await win.waitForFunction(() => window.__papertidyTest?.activeDoc() != null)
        await win.evaluate(async () => {
          const t = window.__papertidyTest
          const id = t?.activeDoc() ?? ''
          await t?.search(id, 'the', 0, 1)
          await t?.run(id, { kind: 'rotatePages', pages: [0], delta: 90 })
          await t?.undo(id)
        })
        // What Chromium does by itself when idle would show here.
        await win.waitForTimeout(5000)
        // The log does see a request: with PaperTidy's own block lifted, one to a closed local port.
        await app.evaluate(async ({ net, session }) => {
          session.defaultSession.webRequest.onBeforeRequest(null)
          await net.fetch('http://127.0.0.1:9/').catch(() => undefined)
        })
      } finally {
        await app.close()
      }
      expect(activity(readFileSync(log, 'utf8'))).toEqual({ hosts: ['127.0.0.1'], proxySearch: [] })
    }
  )
