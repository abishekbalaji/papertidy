import { readFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { provideMupdf } from '@engine/annotations/annotations'
import type { MupdfModule } from '@engine/engine'
import { loadMupdf } from '@engine/core/load-mupdf'
import { exposeStackPointer } from '@shared/util/wasm-guard'

/**
 * The CLI's files (M18, D-041): the bundle sits in a folder with MuPDF's
 * WASM, Tesseract's worker and models, the fonts. In development
 * (`pnpm papertidy`, run from source) they come from node_modules.
 */
export const HERE = dirname(fileURLToPath(import.meta.url))

/** True when running as the built bundle (it has its files beside it). */
export const BUILT = HERE.endsWith(`${sep}cli`) && !HERE.endsWith(`src${sep}cli`)

const ROOT = join(HERE, '..', '..')

/** A file the CLI ships with: beside the bundle, or in node_modules from source. */
export function asset(built: string, fromSource: string): string {
  return BUILT ? join(HERE, built) : join(ROOT, fromSource)
}

let mupdf: Promise<MupdfModule> | undefined

/** MuPDF, compiled from the WASM beside the bundle (or node_modules when run from source). */
export function cliMupdf(): Promise<MupdfModule> {
  mupdf ??= (async () => {
    const wasm = asset('mupdf-wasm.wasm', join('node_modules', 'mupdf', 'dist', 'mupdf-wasm.wasm'))
    // Node's type libraries don't declare WebAssembly (the engine types it opaquely too).
    const { WebAssembly: wasmApi } = globalThis as unknown as {
      WebAssembly: { compile(bytes: Uint8Array): Promise<object> }
    }
    const wasmModule = await wasmApi.compile(exposeStackPointer(new Uint8Array(readFileSync(wasm))))
    const m = await loadMupdf({ wasmModule })
    m.setLog(null)
    provideMupdf(m)
    return m
  })()
  return mupdf
}
