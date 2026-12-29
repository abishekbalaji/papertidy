import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { MupdfModule } from '../../src/engine/engine'
import { startMupdf } from '../../src/engine/core/load-mupdf'
import { exposeStackPointer } from '../../src/shared/util/wasm-guard'

const DIST = join(__dirname, '../../node_modules/mupdf/dist')

let compiled: Promise<object> | undefined
let copies = 0

/**
 * A MuPDF of the test's own, guarded as the app's is (D-047): a file that
 * stops it leaves the other tests alone. The query makes Node load the
 * module again rather than share it.
 */
export async function freshMupdf(): Promise<MupdfModule> {
  const { WebAssembly: wasm } = globalThis as unknown as {
    WebAssembly: { compile(bytes: Uint8Array): Promise<object> }
  }
  compiled ??= wasm.compile(exposeStackPointer(new Uint8Array(readFileSync(join(DIST, 'mupdf-wasm.wasm')))))
  const url = `${pathToFileURL(join(DIST, 'mupdf.js')).href}?copy=${++copies}`
  const mupdf = await startMupdf(
    { wasmModule: await compiled },
    () => import(/* @vite-ignore */ url) as Promise<MupdfModule>
  )
  mupdf.setLog(null)
  return mupdf
}
