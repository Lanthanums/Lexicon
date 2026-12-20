import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// An added renderer module inherits the restrictions unless it owns an explicit capability.
const effects = ['fetch', 'Worker', 'localStorage', 'sessionStorage']
const platformOwners = [
  ['src/platform/lexicalTransport.ts', 'fetch'],
  ['src/platform/libraryWorkers.ts', 'Worker'],
  ['src/platform/{preferences,dailyWord,librarySnapshots}.ts', 'localStorage'],
]
const guardedImports = {
  selector: "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name='lazy'], MemberExpression[object.name='React'][property.name='lazy']",
  message: 'Use lazySection with a local failure view.',
}
const mediaQuery = {
  selector: 'Literal[value=/prefers-(reduced-motion|color-scheme)/]',
  message: 'Read motion and appearance through useReducedMotion and preferences.',
}

const repairRelations = {
  regex: '(^|/)relations([.]ts)?$',
  importNames: ['repairRelations'],
  message: 'Only decoding and library transactions may reconcile the whole library.',
}
const dropPreview = {
  regex: '(^|/)grouping([.]ts)?$',
  importNames: ['createDropPreview'],
  message: 'Use the preview bound to the displayed management view.',
}

function restrictImports(...patterns) {
  return { 'no-restricted-imports': ['error', { patterns }] }
}

function restrictGlobals(blocked) {
  return { 'no-restricted-globals': ['error', { globals: blocked, checkGlobalObject: true }] }
}

export default defineConfig([
  globalIgnores(['dist', 'release', 'verification', 'coverage', 'playwright-report', 'test-results']),
  {
    files: ['electron/**/*.cjs', 'scripts/**/*.{cjs,mjs}', 'tests/**/*.{cjs,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}', 'electron/**/*.cjs'],
    ignores: ['src/platform/startup.ts', 'electron/main.cjs'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['tests/*.e2e.*', 'tests/library-performance.mjs', 'scripts/icons.mjs'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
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
    files: ['src/**/*.{ts,tsx,mts,cts}'],
    rules: restrictGlobals(effects),
  },
  {
    files: ['src/{lib,types}/**/*.{ts,tsx,mts,cts}', 'src/store/librarySession.ts'],
    rules: restrictGlobals([...effects, 'window', 'document', 'navigator', 'self']),
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}'],
    rules: restrictImports(repairRelations, dropPreview),
  },
  { files: ['src/lib/state.ts', 'src/lib/libraryEdits.ts'], rules: restrictImports(dropPreview) },
  { files: ['src/lib/managementView.ts'], rules: restrictImports(repairRelations) },
  ...platformOwners.map(([file, allowed]) => ({
    files: [file],
    rules: restrictGlobals(effects.filter(name => name !== allowed)),
  })),
  {
    files: ['src/**/*.{ts,tsx,mts,cts}'],
    rules: { 'no-restricted-syntax': ['error', guardedImports, mediaQuery] },
  },
  {
    files: ['src/hooks/useReducedMotion.ts', 'src/platform/preferences.ts'],
    rules: { 'no-restricted-syntax': ['error', guardedImports] },
  },
  {
    files: ['src/components/ui/lazySection.ts'],
    rules: { 'no-restricted-syntax': ['error', mediaQuery] },
  },
  {
    files: ['src/**/*.{ts,tsx,mts,cts}'],
    ignores: ['src/platform/desktop.ts'],
    rules: {
      'no-restricted-properties': ['error', {
        object: 'window', property: 'lexicon', message: 'Use the desktop capability adapter.',
      }],
    },
  },
])
