import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig } from 'vite'

/**
 * Tesseract's Node worker script for the CLI (M18): tesseract.js starts it
 * with worker_threads from a file. Only the LSTM cores (PaperTidy asks for
 * OEM.LSTM_ONLY): the legacy ones are swapped for them.
 */
const tesseract = dirname(createRequire(join(__dirname, 'package.json')).resolve('tesseract.js/package.json'))
const core = dirname(createRequire(join(tesseract, 'package.json')).resolve('tesseract.js-core/package.json'))

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^tesseract\.js-core\/tesseract-core-relaxedsimd$/,
        replacement: join(core, 'tesseract-core-relaxedsimd-lstm.js')
      },
      {
        find: /^tesseract\.js-core\/tesseract-core-simd$/,
        replacement: join(core, 'tesseract-core-simd-lstm.js')
      },
      { find: /^tesseract\.js-core\/tesseract-core$/, replacement: join(core, 'tesseract-core-lstm.js') }
    ]
  },
  ssr: { noExternal: true },
  logLevel: 'warn',
  build: {
    ssr: join(tesseract, 'src/worker-script/node/index.js'),
    outDir: 'out/cli',
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { format: 'cjs', entryFileNames: 'tesseract-worker.cjs', codeSplitting: false } }
  }
})
