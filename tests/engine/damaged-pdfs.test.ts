import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GENERATED_DIR } from '../../scripts/fixtures/generate'
import type { EngineResult } from '../../src/shared/engine-types'
import { Engine } from '../../src/engine/engine'
import { buildModel } from '../../src/engine/export/model'
import { fixture } from '../support/fixtures'
import { freshMupdf } from '../support/fresh-mupdf'
import { damage, hostilePdfs } from '../support/hostile-pdfs'

// Rule 6 and D-047: a hostile or damaged PDF gets an answer (or a readable
// refusal) from every read the app does on opening it. Nothing throws past
// the engine, and its memory stays sound. PAPERTIDY_DAMAGED=20000 runs more files.

const FILES = Number(process.env['PAPERTIDY_DAMAGED'] ?? 1500)
const PARTS = 3

/**
 * Nested deeper than any stack: these may stop the engine, but only by
 * JavaScript's own stack running out (the app then replaces the worker),
 * never by running over other memory.
 */
const MAY_STOP: ReadonlySet<string> = new Set(['a page tree 5,000 levels deep', 'forms nested 3,000 deep'])
const RAN_OUT = 'Maximum call stack size exceeded'

/** What the app does with a file on opening, scrolling, exporting and saving it. Returns what went wrong. */
function use(e: Engine, bytes: Uint8Array<ArrayBuffer>): string[] {
  const wrong: string[] = []
  const step = (name: string, fn: () => EngineResult<unknown>): boolean => {
    try {
      const r = fn()
      const detail = r.ok ? '' : (r.error.detail ?? '')
      if (!r.ok && (r.error.code === 'WORKER_CRASHED' || detail.includes(RAN_OUT)))
        wrong.push(`${name}: ${detail}`)
      return r.ok
    } catch (err) {
      wrong.push(`${name} threw: ${String(err)}`)
      return false
    }
  }
  if (step('open', () => e.open('x', bytes))) {
    step('sizes', () => e.pageSizes('x'))
    step('render', () => e.renderPage('x', 0, 1, 0))
    step('text', () => e.pageText('x', 0))
    step('links', () => e.pageLinks('x', 0))
    step('annotations', () => e.pageAnnotations('x', 0))
    step('fields', () => e.pageFields('x', 0))
    step('form', () => e.formIndex('x'))
    step('content', () => e.contentObjects('x', 0))
    step('line', () => e.textLineAt('x', 0, 110, 70))
    step('outline', () => e.outline('x'))
    step('attachments', () => e.attachments('x'))
    step('properties', () => e.properties('x'))
    step('save', () => e.save('x', 'full'))
  }
  e.close('x')
  return wrong
}

/** The engine is still sound: a good file opens, renders and saves. */
function sound(e: Engine): boolean {
  const ok =
    e.open('good', fixture('simple').bytes()).ok &&
    e.renderPage('good', 0, 1, 0).ok &&
    e.save('good', 'full').ok
  e.close('good')
  return ok
}

describe('hostile PDFs (rule 6, D-047)', () => {
  it.each(Object.keys(hostilePdfs()))(
    '%s',
    async (name) => {
      const bytes = hostilePdfs()[name]
      if (!bytes) throw new Error(name)
      const mupdf = await freshMupdf()
      const e = new Engine(mupdf)
      const wrong = use(e, bytes)
      if (MAY_STOP.has(name) && wrong.length > 0) {
        for (const w of wrong) expect(w).toContain(RAN_OUT)
        return
      }
      expect(wrong).toEqual([])
      try {
        const doc = mupdf.Document.openDocument(bytes, 'application/pdf')
        buildModel(doc, { images: true, to: 1 })
      } catch (err) {
        // Refused: fine, export runs in a job that reports it. A fault isn't.
        expect((err as Error).name).not.toBe('RuntimeError')
      }
      expect(sound(e)).toBe(true)
    },
    30_000
  )
})

describe('damaged PDFs (rule 6, D-047)', () => {
  const sources = (): Uint8Array[] =>
    readdirSync(GENERATED_DIR)
      .filter((f) => f.endsWith('.pdf') && !/pathological|heavy|huge/.test(f))
      .sort()
      .map((f) => join(GENERATED_DIR, f))
      .filter((p) => statSync(p).size <= 150_000)
      .map((p) => new Uint8Array(readFileSync(p)))

  it.each(Array.from({ length: PARTS }, (_, k) => k))(
    `part %i of ${PARTS}: each file is opened or refused, and the engine stays sound`,
    async (part) => {
      const from = sources()
      const mupdf = await freshMupdf()
      const e = new Engine(mupdf)
      const wrong: string[] = []
      let opened = 0
      for (let seed = part + 1; seed <= FILES; seed += PARTS) {
        const found = use(e, damage(from, seed))
        if (found.length > 0) wrong.push(`seed ${seed}: ${found.join('; ')}`)
        else opened++
      }
      expect(wrong.slice(0, 5)).toEqual([])
      expect(opened).toBeGreaterThan(0)
      expect(sound(e)).toBe(true)
    },
    600_000
  )
})
