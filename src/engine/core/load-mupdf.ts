import { guardExports, STACK_BYTES, type Guarded } from '../../shared/util/wasm-guard'
import type { MupdfModule } from '../engine'

/**
 * A compiled `mupdf-wasm.wasm` (a `WebAssembly.Module`). Typed opaquely so the
 * engine compiles against Node's libs too, which don't declare WebAssembly.
 */
export type CompiledWasm = object

interface WasmGlobals {
  WebAssembly: {
    instantiate(
      module: CompiledWasm,
      imports: unknown
    ): Promise<{ readonly exports: Readonly<Record<string, unknown>> }>
  }
  reportError?: (err: unknown) => void
  $libmupdf_wasm_Module?: {
    instantiateWasm(imports: unknown, onSuccess: (instance: object, module: CompiledWasm) => void): object
    /** Added by MuPDF's glue as it starts. */
    _wasm_malloc?(size: number): number
  }
}

export interface LoadOptions {
  /**
   * Workers receive one compiled module from the renderer so each new worker
   * only instantiates (fast) instead of fetching and compiling 10 MB of WASM (D-004).
   * Compiled from `exposeStackPointer`'s bytes, its calls are guarded (D-047).
   */
  readonly wasmModule?: CompiledWasm
}

let loading: Promise<MupdfModule> | undefined

/** Loads MuPDF once per JS realm (worker or Node process). */
export function loadMupdf(opts: LoadOptions = {}): Promise<MupdfModule> {
  // Dynamic import so startMupdf's settings are in place when mupdf.js runs its top-level await.
  loading ??= startMupdf(opts, () => import('mupdf'))
  return loading
}

/** Starts one MuPDF: `load` imports it (tests import a copy of their own). */
export async function startMupdf(
  { wasmModule }: LoadOptions,
  load: () => Promise<MupdfModule>
): Promise<MupdfModule> {
  const g = globalThis as unknown as WasmGlobals
  let guarded: Guarded | null = null
  if (wasmModule) {
    // Read by mupdf.js at import time to configure its Emscripten runtime.
    g.$libmupdf_wasm_Module = {
      instantiateWasm(imports: unknown, onSuccess: (instance: object, module: CompiledWasm) => void) {
        g.WebAssembly.instantiate(wasmModule, imports).then(
          (instance) => {
            guarded = guardExports(instance.exports)
            onSuccess({ exports: guarded.exports }, wasmModule)
          },
          (err: unknown) => {
            // Emscripten has no failure callback here; surface it as an
            // uncaught error so the worker supervisor sees the worker die.
            if (g.reportError) g.reportError(err)
            else
              setTimeout(() => {
                throw err
              })
          }
        )
        return {}
      }
    }
  }
  const mupdf = await load()
  const block = g.$libmupdf_wasm_Module?._wasm_malloc?.(STACK_BYTES)
  const guard = guarded as Guarded | null
  if (block) guard?.moveStack(block)
  if (guard) quietDrops(mupdf, guard)
  return mupdf
}

/**
 * Freeing an object of a stopped engine does nothing: it would throw, from
 * `finally` blocks (hiding the first error) and from garbage collection.
 */
function quietDrops(mupdf: MupdfModule, guard: Guarded): void {
  for (const c of Object.values(mupdf) as unknown[]) {
    if (typeof c !== 'function' || !Object.hasOwn(c, '_drop')) continue
    const type = c as unknown as { _drop: (pointer: number) => void }
    const drop = type._drop
    type._drop = (pointer) => {
      if (!guard.stopped()) drop(pointer)
    }
  }
}
