import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/support/global-setup.ts',
  timeout: 60_000,
  // CI's machines are at times several times slower: opening a file took 8 s instead of 1.5 s.
  expect: { timeout: process.env['CI'] ? 20_000 : 5_000 },
  workers: 1,
  reporter: [['list']]
})
