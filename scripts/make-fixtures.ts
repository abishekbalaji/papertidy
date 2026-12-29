import { loadMupdf } from '../src/engine/core/load-mupdf'
import { GENERATED_DIR, generateFixtures } from './fixtures/generate'

/** `pnpm fixtures`: regenerate tests/fixtures/generated/. */
async function main(): Promise<void> {
  const t0 = performance.now()
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  const manifest = await generateFixtures(mupdf)
  const names = Object.keys(manifest.fixtures)
  console.log(
    `Generated ${names.length} fixtures in ${GENERATED_DIR} (${((performance.now() - t0) / 1000).toFixed(1)}s)`
  )
  for (const [name, f] of Object.entries(manifest.fixtures)) console.log(`  ${name.padEnd(20)} ${f.file}`)
}

main().catch((err: unknown) => {
  console.error(err)
  process.exit(1)
})
