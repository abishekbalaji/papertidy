import { join } from 'node:path'
import { defineConfig } from 'vite'

/** The CLI (M18, D-041): plain Node, ESM (mupdf.js uses top-level await), dependencies inside. */
export default defineConfig({
  resolve: {
    alias: { '@shared': join(__dirname, 'src/shared'), '@engine': join(__dirname, 'src/engine') }
  },
  ssr: { noExternal: true },
  logLevel: 'warn',
  build: {
    ssr: join(__dirname, 'src/cli/main.ts'),
    outDir: 'out/cli',
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rollupOptions: {
      output: {
        format: 'es',
        entryFileNames: 'folio.mjs',
        codeSplitting: false,
        // Bundled CommonJS (tesseract.js) expects these; an ES module has to make them.
        banner: [
          "import { createRequire as __folioRequire } from 'node:module'",
          "import { fileURLToPath as __folioPath } from 'node:url'",
          "import { dirname as __folioDir } from 'node:path'",
          'const require = __folioRequire(import.meta.url)',
          'const __filename = __folioPath(import.meta.url)',
          'const __dirname = __folioDir(__filename)'
        ].join('\n')
      }
    }
  }
})
