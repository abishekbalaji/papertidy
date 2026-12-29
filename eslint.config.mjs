import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'release/**',
      'node_modules/**',
      'tests/fixtures/generated/**',
      // A stand-in program (plain Node CommonJS), not part of the TypeScript project.
      'tests/fixtures/fake-soffice.cjs',
      // Plain Electron script with no TS project (`pnpm icon`).
      'scripts/make-icon.cjs',
      'test-results/**',
      'playwright-report/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.web.json', './tsconfig.e2e.json'],
        tsconfigRootDir: import.meta.dirname
      }
    },
    rules: {
      // Rule 9: an `any` must carry an eslint-disable comment that says why.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }]
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' }
  },
  {
    files: ['src/main/**', 'src/preload/**', 'scripts/**', 'tests/**', '*.config.*'],
    languageOptions: { globals: globals.node }
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules
  },
  {
    // The renderer must never import the PDF engine directly (docs/ARCHITECTURE.md).
    files: ['src/renderer/src/**/*.{ts,tsx}'],
    ignores: ['src/renderer/src/workers/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'mupdf', message: 'Only workers may import mupdf.' }] }
      ]
    }
  },
  {
    // Plain JavaScript, in no TS project: this file and the landing page's script.
    files: ['**/*.mjs', 'site/**/*.js'],
    ...tseslint.configs.disableTypeChecked
  },
  {
    files: ['site/**/*.js'],
    languageOptions: { globals: globals.browser }
  },
  prettier
)
