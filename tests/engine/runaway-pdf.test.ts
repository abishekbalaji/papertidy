import { expect, it } from 'vitest'
import { Engine } from '../../src/engine/engine'
import { ENGINE_FAULT } from '../../src/shared/util/wasm-guard'
import { fixture } from '../support/fixtures'
import { freshMupdf } from '../support/fresh-mupdf'
import { runawayPdf } from '../support/hostile-pdfs'

// D-047: a file nested deeper than any stack stops the engine it runs in for
// good (the app replaces the worker), before anything is damaged.

it('stops cleanly, without touching other memory, and refuses to go on', async () => {
  const mupdf = await freshMupdf()
  const e = new Engine(mupdf)
  expect(e.open('good', fixture('simple').bytes()).ok).toBe(true)
  expect(e.open('deep', runawayPdf()).ok).toBe(true)
  // In MuPDF's own 64 KB this was "memory access out of bounds": damage, then a trap.
  const said: string[] = []
  for (const r of [e.renderPage('deep', 0, 1, 0), e.save('deep', 'full'), e.pageText('deep', 0)])
    said.push(r.ok ? 'ok' : `${r.error.code} ${r.error.detail ?? ''}`)
  expect(said.join('\n')).toContain('Maximum call stack size exceeded')
  expect(said.join('\n')).not.toContain('out of bounds')
  // Nothing is read or written from the stopped engine, a good document included.
  const save = e.save('good', 'full')
  expect(save).toMatchObject({ ok: false, error: { code: 'WORKER_CRASHED' } })
  expect(save.ok ? '' : save.error.detail).toContain(ENGINE_FAULT)
})
