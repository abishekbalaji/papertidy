import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Tesseract's files for OCR (M11), served by PaperTidy itself (rule 7: never a
 * CDN): the worker script, the three LSTM-only core builds (tesseract.js
 * picks one by the CPU's SIMD support) and the bundled languages' models
 * (`best_int`, LSTM only). They land in out/renderer/tesseract/ at build
 * time and are served from node_modules in development.
 */

const root = join(__dirname, '..', 'node_modules')

export const OCR_LANGUAGES = ['eng', 'deu', 'fra', 'spa', 'ita', 'por', 'nld'] as const

/** Published path (under tesseract/) → file. */
export function tesseractFiles(): Map<string, string> {
  const files = new Map<string, string>()
  // tesseract.js-core is tesseract.js's dependency, not hoisted by pnpm: found from there.
  const coreDir = dirname(
    createRequire(join(root, 'tesseract.js', 'package.json')).resolve('tesseract.js-core/package.json')
  )
  files.set('worker.min.js', join(root, 'tesseract.js', 'dist', 'worker.min.js'))
  for (const core of ['tesseract-core-relaxedsimd-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-lstm'])
    files.set(`core/${core}.wasm.js`, join(coreDir, `${core}.wasm.js`))
  for (const lang of OCR_LANGUAGES)
    files.set(
      `lang/${lang}.traineddata.gz`,
      join(root, '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`)
    )
  return files
}

export function tesseractAssets(): Plugin {
  const files = tesseractFiles()
  return {
    name: 'papertidy-tesseract-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /^\/tesseract\/(.+)$/.exec(req.url?.split('?')[0] ?? '')
        const file = m?.[1] ? files.get(m[1]) : undefined
        if (!file) {
          next()
          return
        }
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream')
        res.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const [name, file] of files)
        this.emitFile({ type: 'asset', fileName: `tesseract/${name}`, source: readFileSync(file) })
    }
  }
}
