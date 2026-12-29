import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@engine': resolve(__dirname, 'src/engine')
    }
  },
  test: {
    environment: 'node',
    include: [
      'src/**/*.test.ts',
      'tests/unit/**/*.test.ts',
      'tests/engine/**/*.test.ts',
      'tests/spikes/**/*.test.ts',
      'tests/cli/**/*.test.ts'
    ],
    globalSetup: ['tests/support/global-setup.ts'],
    // Engine tests open 1500-page and huge-image fixtures.
    // GitHub's machines are at times several times slower.
    testTimeout: process.env['CI'] ? 120_000 : 30_000,
    passWithNoTests: true
  }
})
