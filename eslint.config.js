import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'release', 'verification', 'coverage', 'playwright-report', 'test-results']),
  {
    files: ['electron/**/*.cjs', 'scripts/**/*.{cjs,mjs}', 'tests/**/*.{cjs,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['tests/*.e2e.*', 'tests/library-performance.mjs', 'scripts/icons.mjs'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    files: ['src/{lib,types}/**/*.{ts,tsx}', 'src/store/librarySession.ts'],
    rules: {
      'no-restricted-globals': ['error', {
        globals: ['window', 'document', 'navigator', 'self', 'Worker', 'localStorage', 'sessionStorage', 'fetch'],
        checkGlobalObject: true,
      }],
    },
  },
  {
    files: ['src/*.{ts,tsx}', 'src/{pages,sections,components,hooks,store}/**/*.{ts,tsx}'],
    ignores: ['src/store/librarySession.ts'],
    rules: {
      'no-restricted-globals': ['error', {
        globals: ['Worker', 'fetch', 'localStorage', 'sessionStorage'], checkGlobalObject: true,
      }],
    },
  },
  {
    files: ['src/platform/dictionary/**/*.ts', 'src/platform/{dailyWord,dictionary,synonyms}.ts'],
    rules: { 'no-restricted-globals': ['error', { globals: ['fetch'], checkGlobalObject: true }] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/hooks/useReducedMotion.ts', 'src/platform/preferences.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'Literal[value=/prefers-(reduced-motion|color-scheme)/]',
        message: 'Read motion and appearance through useReducedMotion and preferences.',
      }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/platform/desktop.ts'],
    rules: {
      'no-restricted-properties': ['error', {
        object: 'window', property: 'lexicon', message: 'Use the desktop capability adapter.',
      }],
    },
  },
])
