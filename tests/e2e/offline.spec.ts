import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fixture } from '../support/fixtures'
import { launchApp, makeTempDir } from './launch'

// Rule 7: PaperTidy contacts nobody. Chromium's own log of everything the
// network stack did while a document is opened, searched, edited and saved.

/** Hosts asked for or looked up, by the log. */
function hosts(log: string): string[] {
  const { constants, events } = JSON.parse(log) as {
    constants: { logEventTypes: Record<string, number> }
    events: { type: number; params?: { url?: string; host?: string } }[]
  }
  expect(Object.keys(constants.logEventTypes).length).toBeGreaterThan(100)
  const out = events.flatMap(({ params }) => {
    if (params?.host) return [params.host]
    const url = params?.url
    return url && /^(https?|wss?):/i.test(url) ? [new URL(url).host] : []
  })
  return [...new Set(out)]
}

test('using PaperTidy makes no network request and looks up no host', { tag: '@smoke' }, async () => {
  const dir = makeTempDir('papertidy-e2e-offline-')
  const app = await launchApp({ args: [fixture('forms').path, fixture('simple').path] })
  try {
    const win = await app.firstWindow()
    const record = async (name: string, during: () => Promise<void>): Promise<string[]> => {
      const file = join(dir, name)
      await app.evaluate(({ session }, f) => session.defaultSession.netLog.startLogging(f), file)
      await during()
      await app.evaluate(({ session }) => session.defaultSession.netLog.stopLogging())
      return hosts(readFileSync(file, 'utf8'))
    }

    const used = await record('use.json', async () => {
      await win.reload()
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
    })
    expect(used).toEqual([])

    // The log does see a request: with PaperTidy's own block lifted, one to a closed local port.
    const control = await record('control.json', async () => {
      await app.evaluate(async ({ net, session }) => {
        session.defaultSession.webRequest.onBeforeRequest(null)
        await net.fetch('http://127.0.0.1:9/').catch(() => undefined)
      })
    })
    expect(control).toContain('127.0.0.1:9')
  } finally {
    await app.close()
  }
})
