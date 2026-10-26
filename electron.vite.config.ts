import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tesseractAssets } from './scripts/vite-tesseract'

const shared = resolve(__dirname, 'src/shared')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': shared } },
    // Bundle main's dependencies (signing, M9): the package has no node_modules (electron-builder.yml).
    build: { externalizeDeps: false }
  },
  preload: {
    resolve: { alias: { '@shared': shared } }
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': shared,
        '@engine': resolve(__dirname, 'src/engine'),
        // For `@mupdf-dist/mupdf-wasm.wasm?url`: the renderer compiles the WASM once
        // for all workers. (The package's exports map hides dist/ from bare imports.)
        '@mupdf-dist': resolve(__dirname, 'node_modules/mupdf/dist')
      }
    },
    // ES workers: mupdf.js uses top-level await and the engine imports it dynamically.
    worker: { format: 'es' },
    // Pre-bundling breaks mupdf's relative wasm URL; it's already ESM.
    optimizeDeps: { exclude: ['mupdf'] },
    // Tesseract's worker, cores and language models, served locally (M11).
    plugins: [react(), tailwindcss(), tesseractAssets()]
  }
})
