/**
 * Keeps MuPDF's WASM usable after errors (D-047, spike S91). MuPDF's own
 * errors leave WASM as JavaScript exceptions, which skip the code that gives
 * C stack space back: each one leaked 64 bytes of a 64 KB stack, and after
 * about 965 of them the stack ran into other memory and corrupted it.
 *
 * The stack pointer is the module's only global but isn't exported, so
 * `exposeStackPointer` adds one export for it, and `guardExports` puts it
 * back whenever a call throws. The loader also moves the stack into a
 * STACK_BYTES block (`moveStack`): nothing stops C code running past 64 KB,
 * and a file with forms nested 3,000 deep did. In the larger one,
 * JavaScript's own stack runs out first, which is an error, not damage.
 * After a real fault (a trap, or the JavaScript
 * stack running out inside WASM) nothing in the heap can be trusted: every
 * later call throws, so a document is never written from it.
 *
 * Plain bytes and functions, so the renderer (which compiles the module), the
 * workers and the CLI share it.
 */

const STACK_EXPORT = 'papertidy_stack_pointer'

/** What calls throw after a fault; classifyError knows it. */
export const ENGINE_FAULT = 'The PDF engine stopped after a memory fault'

/** The C stack MuPDF gets instead of its own 64 KB. */
export const STACK_BYTES = 32 * 1024 * 1024

const GLOBAL_SECTION = 6
const EXPORT_SECTION = 7
const KIND_GLOBAL = 3
const I32 = 0x7f

/** An unsigned LEB128 number at `at`: its value and where the next byte is. */
function readLeb(b: Uint8Array, at: number): [number, number] {
  let value = 0
  let shift = 0
  for (let k = at; k < b.length; k++) {
    const byte = b[k] ?? 0
    value |= (byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return [value >>> 0, k + 1]
    shift += 7
  }
  throw new Error('Unexpected end of the WASM module')
}

function leb(value: number): number[] {
  const out: number[] = []
  let v = value
  do {
    const byte = v & 0x7f
    v >>>= 7
    out.push(v === 0 ? byte : byte | 0x80)
  } while (v !== 0)
  return out
}

/**
 * `wasm` with its stack pointer exported. Returned unchanged when the module
 * isn't built as expected (one mutable i32 global): a unit test fails then,
 * so a MuPDF update can't lose the guard unnoticed.
 */
export function exposeStackPointer(wasm: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  let stackGlobal = false
  for (let at = 8; at < wasm.length;) {
    const id = wasm[at]
    const [size, body] = readLeb(wasm, at + 1)
    const end = body + size
    if (id === GLOBAL_SECTION) {
      const [count, first] = readLeb(wasm, body)
      stackGlobal = count === 1 && wasm[first] === I32 && wasm[first + 1] === 1
    }
    if (id === EXPORT_SECTION) {
      if (!stackGlobal) return wasm
      const [count, first] = readLeb(wasm, body)
      const entry = [STACK_EXPORT.length, ...new TextEncoder().encode(STACK_EXPORT), KIND_GLOBAL, 0]
      const head = leb(count + 1)
      const section = [EXPORT_SECTION, ...leb(head.length + (end - first) + entry.length), ...head]
      const out = new Uint8Array(at + section.length + (end - first) + entry.length + (wasm.length - end))
      out.set(wasm.subarray(0, at))
      out.set(section, at)
      out.set(wasm.subarray(first, end), at + section.length)
      out.set(entry, at + section.length + (end - first))
      out.set(wasm.subarray(end), at + section.length + (end - first) + entry.length)
      return out
    }
    at = end
  }
  return wasm
}

type WasmFunction = (...args: unknown[]) => unknown

/** A trap, or JavaScript's stack running out inside WASM: not one of MuPDF's own errors. */
const isFault = (err: unknown): err is Error =>
  err instanceof RangeError || (err instanceof Error && err.name === 'RuntimeError')

export interface Guarded {
  /** The instance's exports, each function guarded. */
  readonly exports: Record<string, unknown>
  /**
   * Puts the C stack in the block of STACK_BYTES at `block`. Only between
   * calls: nothing may be on the old stack. False when the module doesn't
   * export its stack pointer (then nothing is guarded either).
   */
  readonly moveStack: (block: number) => boolean
  /** A fault has stopped the engine: calls throw. */
  readonly stopped: () => boolean
}

/**
 * The instance's exports, guarded; as they are when the module doesn't
 * export its stack pointer.
 */
export function guardExports(exports: Readonly<Record<string, unknown>>): Guarded {
  const stack = exports[STACK_EXPORT] as { value: number } | undefined
  if (!stack) return { exports: { ...exports }, moveStack: () => false, stopped: () => false }
  let fault: string | null = null
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(exports)) {
    if (typeof value !== 'function') {
      out[name] = value
      continue
    }
    const fn = value as WasmFunction
    out[name] = (...args: unknown[]): unknown => {
      if (fault !== null) throw new Error(`${ENGINE_FAULT} (${fault})`)
      const top = stack.value
      try {
        return fn(...args)
      } catch (err) {
        if (isFault(err)) fault = err.message
        else stack.value = top
        throw err
      }
    }
  }
  return {
    exports: out,
    moveStack(block) {
      // It grows down, and C expects it on a 16-byte boundary.
      stack.value = (block + STACK_BYTES) & ~15
      return true
    },
    stopped: () => fault !== null
  }
}
