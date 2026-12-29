import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GENERATED_DIR, generateFixtures, readManifest } from '../../scripts/fixtures/generate'
import type { FixtureEntry, FixtureManifest } from '../../scripts/fixtures/manifest'
import { loadMupdf } from '../../src/engine/core/load-mupdf'

/** Generates fixtures if they're missing or stale. Used as Vitest/Playwright global setup. */
export async function ensureFixtures(): Promise<FixtureManifest> {
  const existing = readManifest()
  if (existing) return existing
  const mupdf = await loadMupdf()
  mupdf.setLog(null)
  return await generateFixtures(mupdf)
}

export function manifest(): FixtureManifest {
  const m = readManifest()
  if (!m) throw new Error('Fixtures missing: run `pnpm fixtures`')
  return m
}

export function fixture(name: string): FixtureEntry & { path: string; bytes: () => Uint8Array } {
  const entry = manifest().fixtures[name]
  if (!entry) throw new Error(`Unknown fixture ${name}`)
  const path = join(GENERATED_DIR, entry.file)
  return { ...entry, path, bytes: () => new Uint8Array(readFileSync(path)) }
}
