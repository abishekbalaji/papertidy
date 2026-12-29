import { chmodSync, copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { OCR_LANGUAGES } from './vite-tesseract'

/**
 * Builds the CLI (M18, D-041) into out/cli/:
 * - papertidy.mjs: the CLI, ESM (mupdf.js uses top-level await), every
 *   dependency inside except Node's own modules;
 * - tesseract-worker.cjs: Tesseract's Node worker script with its LSTM
 *   cores, which tesseract.js starts with worker_threads from a file;
 * - beside them: MuPDF's WASM, the bundled OCR models (lang/) and the Noto
 *   fonts (fonts/);
 * - the launchers papertidy.cmd and papertidy, which the packaged app carries in
 *   resources/cli/ (electron-builder extraResources) and which start the
 *   CLI on PaperTidy's executable.
 * Runs with plain Node, or on PaperTidy's own runtime (ELECTRON_RUN_AS_NODE=1).
 */

const root = resolve(__dirname, '..')
const out = join(root, 'out', 'cli')
const nm = join(root, 'node_modules')
export const CLI_FONTS: Readonly<Record<string, string>> = {
  'NotoSans-Regular.ttf': '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf',
  'NotoSans-Bold.ttf': '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf'
}

function main(): void {
  rmSync(out, { recursive: true, force: true })
  // Vite's own command for each config: its build() API, run under tsx, didn't apply the aliases.
  // (vite's exports map hides bin/: found from its package.json.)
  const vite = join(
    dirname(createRequire(join(root, 'package.json')).resolve('vite/package.json')),
    'bin',
    'vite.js'
  )
  for (const config of ['vite.cli-worker.config.ts', 'vite.cli.config.ts'])
    execFileSync(process.execPath, [vite, 'build', '-c', join(root, config)], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' }
    })
  copyFileSync(join(nm, 'mupdf', 'dist', 'mupdf-wasm.wasm'), join(out, 'mupdf-wasm.wasm'))
  // The LSTM cores' WASM, which each core loads from beside the worker.
  const tesseract = dirname(createRequire(join(root, 'package.json')).resolve('tesseract.js/package.json'))
  const core = dirname(
    createRequire(join(tesseract, 'package.json')).resolve('tesseract.js-core/package.json')
  )
  for (const c of ['tesseract-core-relaxedsimd-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-lstm'])
    copyFileSync(join(core, `${c}.wasm`), join(out, `${c}.wasm`))
  mkdirSync(join(out, 'lang'), { recursive: true })
  for (const lang of OCR_LANGUAGES)
    copyFileSync(
      join(nm, '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`),
      join(out, 'lang', `${lang}.traineddata.gz`)
    )
  mkdirSync(join(out, 'fonts'), { recursive: true })
  for (const [name, from] of Object.entries(CLI_FONTS)) copyFileSync(join(nm, from), join(out, 'fonts', name))
  for (const launcher of ['papertidy.cmd', 'papertidy'])
    copyFileSync(join(root, 'scripts', 'cli-launchers', launcher), join(out, launcher))
  chmodSync(join(out, 'papertidy'), 0o755)
  process.stdout.write(`CLI built in ${out}\n`)
}

try {
  main()
} catch (err) {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
  process.exit(1)
}
