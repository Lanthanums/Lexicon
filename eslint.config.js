import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'release', 'verification', 'coverage', 'playwright-report', 'test-results']),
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
    files: ['src/lib/**/*.ts', 'src/types/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', 'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'fetch'],
    },
  },
  {
    files: ['src/{pages,sections,components,hooks}/**/*.{ts,tsx}'],
    rules: { 'no-restricted-globals': ['error', 'fetch'] },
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
