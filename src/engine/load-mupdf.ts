import type { MupdfModule } from './engine'

/**
 * A compiled `mupdf-wasm.wasm` (a `WebAssembly.Module`). Typed opaquely so the
 * engine compiles against Node's libs too, which don't declare WebAssembly.
 */
export type CompiledWasm = object

interface WasmGlobals {
  WebAssembly: { instantiate(module: CompiledWasm, imports: unknown): Promise<object> }
  reportError?: (err: unknown) => void
  $libmupdf_wasm_Module?: unknown
}

export interface LoadOptions {
  /**
   * Workers receive one compiled module from the renderer so each new worker
   * only instantiates (fast) instead of fetching and compiling 10 MB of WASM (D-004).
   */
  readonly wasmModule?: CompiledWasm
}

let loading: Promise<MupdfModule> | undefined

/** Loads MuPDF once per JS realm (worker or Node process). */
export function loadMupdf(opts: LoadOptions = {}): Promise<MupdfModule> {
  loading ??= (async () => {
    const { wasmModule } = opts
    if (wasmModule) {
      const g = globalThis as unknown as WasmGlobals
      // Read by mupdf.js at import time to configure its Emscripten runtime.
      g.$libmupdf_wasm_Module = {
        instantiateWasm(imports: unknown, onSuccess: (instance: object, module: CompiledWasm) => void) {
          g.WebAssembly.instantiate(wasmModule, imports).then(
            (instance) => {
              onSuccess(instance, wasmModule)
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
    // Dynamic import so the config above is in place when mupdf.js runs its top-level await.
    return import('mupdf')
  })()
  return loading
}
