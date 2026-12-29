import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, makeTempDir } from './launch'

test('the first start brings Folio’s settings and saved signatures along, still readable (D-049)', async () => {
  const root = makeTempDir('papertidy-carry-')
  const old = join(root, 'folio')
  mkdirSync(old)
  // A profile as Folio left it: the same stores, under its own key.
  let app = await launchApp({ userDataDir: old })
  let win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  const id = await win.evaluate(async () => {
    await window.papertidy.settings.update({ annotationAuthor: 'Ada from Folio' })
    const e = await window.papertidy.signatures.add('signature', 'draw', {
      type: 'strokes',
      width: 200,
      height: 60,
      strokes: [
        [
          [10, 30],
          [60, 5],
          [190, 20]
        ]
      ],
      color: [0, 0, 0.8],
      lineWidth: 3
    })
    return e.id
  })
  await app.close()
  const before = readFileSync(join(old, 'signatures', 'index.sig'))

  app = await launchApp({ userDataDir: join(root, 'papertidy') })
  win = await app.firstWindow()
  await win.waitForFunction(() => window.__papertidyTest !== undefined)
  const r = await win.evaluate(async (sig) => {
    const payload = await window.papertidy.signatures.read(sig)
    return {
      author: (await window.papertidy.settings.get()).annotationAuthor,
      strokes: payload.type === 'strokes' ? payload.strokes[0]?.length : null
    }
  }, id)
  await app.close()
  expect(r).toEqual({ author: 'Ada from Folio', strokes: 3 })
  // Folio's own copy is as it was.
  expect(readFileSync(join(old, 'signatures', 'index.sig')).equals(before)).toBe(true)
})
