import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { Engine, type MupdfModule } from '../../src/engine/engine'
import { classifyError } from '../../src/engine/core/errors'
import { loadMupdf } from '../../src/engine/core/load-mupdf'
import { ENGINE_FAULT, exposeStackPointer, guardExports, STACK_BYTES } from '../../src/shared/util/wasm-guard'
import { fixture } from '../support/fixtures'

// D-047 (spike S91): MuPDF's errors leaked C stack; after about 965 the
// engine's memory was corrupted. Guarded, they leave nothing behind.

const { WebAssembly: wasm } = globalThis as unknown as {
  WebAssembly: {
    compile(bytes: Uint8Array): Promise<object>
    Module: { exports(m: object): { name: string; kind: string }[] }
    RuntimeError: new (message: string) => Error
  }
}
const original = (): Uint8Array<ArrayBuffer> =>
  new Uint8Array(readFileSync(join(__dirname, '../../node_modules/mupdf/dist/mupdf-wasm.wasm')))

let mupdf: MupdfModule
beforeAll(async () => {
  mupdf = await loadMupdf({ wasmModule: await wasm.compile(exposeStackPointer(original())) })
  mupdf.setLog(null)
})

describe('the WASM guard (D-047)', () => {
  it('adds one export to the installed MuPDF: its stack pointer', async () => {
    const before = wasm.Module.exports(await wasm.compile(original()))
    const after = wasm.Module.exports(await wasm.compile(exposeStackPointer(original())))
    expect(after).toHaveLength(before.length + 1)
    expect(after.at(-1)).toEqual({ name: 'papertidy_stack_pointer', kind: 'global' })
  })

  it('leaves a module it doesn’t recognise as it is', () => {
    const empty = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
    expect(exposeStackPointer(empty)).toBe(empty)
  })

  it('5,000 errors in one engine: the open document still renders, edits and saves', () => {
    const e = new Engine(mupdf)
    expect(e.open('d', fixture('simple').bytes()).ok).toBe(true)
    const damaged = new Uint8Array(Buffer.from(`%PDF-1.7\n${'A'.repeat(200)}`))
    const codes = new Set<string>()
    for (let k = 0; k < 5000; k++) {
      const r = e.open('bad', damaged)
      if (!r.ok) codes.add(r.error.code)
    }
    expect([...codes]).toEqual(['CORRUPT'])
    expect(e.renderPage('d', 0, 1, 0).ok).toBe(true)
    expect(e.apply('d', { kind: 'rotatePages', pages: [0], delta: 90 }).ok).toBe(true)
    const saved = e.save('d', 'full')
    expect(saved.ok && new Engine(mupdf).open('again', saved.value.bytes).ok).toBe(true)
  })

  it('an error puts the stack pointer back; a fault stops every later call', () => {
    const papertidy_stack_pointer = { value: 1000 }
    let next: Error | null = null
    const { exports, moveStack } = guardExports({
      papertidy_stack_pointer,
      memory: 'memory',
      call: () => {
        papertidy_stack_pointer.value -= 64
        if (next) throw next
        papertidy_stack_pointer.value += 64
        return 7
      }
    })
    const g = exports as { call(): number; memory: string }
    expect(g.memory).toBe('memory')
    expect(g.call()).toBe(7)
    next = new Error('syntax error')
    expect(() => g.call()).toThrow('syntax error')
    expect(papertidy_stack_pointer.value).toBe(1000)
    expect(moveStack(4)).toBe(true)
    expect(papertidy_stack_pointer.value).toBe(STACK_BYTES)
    next = new wasm.RuntimeError('memory access out of bounds')
    expect(() => g.call()).toThrow('memory access out of bounds')
    next = null
    let later: unknown
    try {
      g.call()
    } catch (err) {
      later = err
    }
    expect(String(later)).toContain(ENGINE_FAULT)
    // Both make the host replace the worker, on opening too.
    expect(classifyError(later, 'open').code).toBe('WORKER_CRASHED')
    expect(classifyError(new wasm.RuntimeError('unreachable'), 'other').code).toBe('WORKER_CRASHED')
  })
})
