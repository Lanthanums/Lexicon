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

const transaction = ['src/store/librarySession.ts']
const useSession = 'Commit library changes via the current session actions.'
// A consumer can own one operation without gaining all other restricted imports.
const operations = [
  ['librarySnapshots', ['libraryRecovery', 'watchLibrarySaves'], ['src/store/openLibrary.ts'],
    'Only openLibrary connects the live session to snapshot writes.'],
  ['librarySnapshots', ['createLibrarySnapshots'], [], 'Use the existing profile store.'],
  ['desktop', ['getDesktopBridge'], ['src/platform/preferences.ts', 'src/platform/librarySnapshots.ts'],
    'Use desktop capabilities through their platform owners.'],
  ['librarySession', ['createLibrarySession'], ['src/store/openLibrary.ts'], 'Use the current LibraryProvider.'],
  ['openLibrary', ['openLibrary'], ['src/store/library.tsx'], 'Only startup and the practice provider open a library.'],
  ['libraryEdits', ['editLibrary', 'finalizeLibraryDraft', 'deleteManagedItem', 'replaceDefinition', 'applyClusters'], transaction],
  ['managementEdits', ['saveManagementEdits'], transaction],
  ['grouping', ['mergeGroups', 'removeGroupMember'], transaction],
  ['batchEntry', ['saveEntryBatch'], transaction],
  ['batchEntry', ['insertPlanned'], []],
  ['learn', ['recordSuggestion'], transaction],
  ['dictionaryProviders', ['changeProviders'], transaction],
  ['memorySchedule', ['recordReviews'], transaction],
  ['grouping', ['saveGroup'], ['src/lib/managementEdits.ts'], 'Stage group edits through the management draft.'],
  ['grouping', ['createDropPreview'], ['src/lib/managementView.ts'], 'Use the preview bound to the displayed view.'],
  ['state', ['isDecodedSnapshot'], ['src/platform/libraryWorkers.ts'],
    'Only the decoder worker returns prevalidated tables. Decode or normalize other inputs.'],
  ['state', ['validateLibraryTables'], ['src/lib/libraryEdits.ts'],
    'Only a transaction may validate repaired tables. Decode text or normalize borrowed inputs instead.'],
  ['relations', ['archiveDissolvedRelations'], ['src/lib/libraryEdits.ts'],
    'Only finalizing a transaction can archive dissolved relations.'],
  ['relations', ['repairRelations'], ['src/lib/libraryEdits.ts'],
    'Repair membership only on private transaction drafts.'],
  ['relations', ['restoreValidatedRelations'], ['src/lib/state.ts'],
    'Only the decoder may rely on validated membership and reverse links.'],
]

const owners = new Set(operations.flatMap(([, , files]) => files))

// Match renderer aliases and relative paths, never a package with a coincidentally
// identical name. Bundler resolution maps a .js specifier to the same .ts file.
// esquery uses / as its regex delimiter.
function localModule(names) {
  return String.raw`^(@|[.]{1,2})\x2f(.*\x2f)?(${names})([.][jt]s)?$`
}

function importRules(file) {
  const patterns = operations
    .filter(([, , allowed]) => !allowed.includes(file))
    .map(([module, importNames, , message = useSession]) => ({
      regex: localModule(module),
      importNames,
      message,
    }))
  return { 'no-restricted-imports': ['error', { patterns }] }
}

const protectedModules = [...new Set(operations.map(([module]) => module))]
const modulePattern = `/${localModule(protectedModules.join('|'))}/`

function syntaxRules({ startup, loadsSections, readsMedia } = {}) {
  // Startup fetches the decoder and session code alongside the application.
  // Re-exports and require still use the full list.
  const dynamic = startup
    ? `/${localModule(protectedModules.filter(name => name !== 'librarySnapshots' && name !== 'openLibrary').join('|'))}/`
    : modulePattern
  const checks = [{
    selector: [
      `:matches(ExportAllDeclaration, ExportNamedDeclaration)[source.value=${modulePattern}]`,
      `ImportExpression[source.value=${dynamic}]`,
      `ImportExpression[source.quasis.0.value.cooked=${dynamic}]`,
      `CallExpression[callee.name='require'][arguments.0.value=${modulePattern}]`,
      `CallExpression[callee.name='require'][arguments.0.quasis.0.value.cooked=${modulePattern}]`,
    ].join(', '),
    message: 'Use static named imports so the module owner can be checked.',
  }]
  if (!loadsSections) checks.push(guardedImports)
  if (!readsMedia) checks.push(mediaQuery)
  return { 'no-restricted-syntax': ['error', ...checks] }
}

function restrictGlobals(blocked) {
  return { 'no-restricted-globals': ['error', { globals: blocked, checkGlobalObject: true }] }
}

const typescript = '**/*.{ts,tsx,mts,cts}'
const javascript = '**/*.{js,cjs,mjs}'
const renderer = `src/${typescript}`
const desktop = `{electron,shared}/${javascript}`
const buildConfigs = '*.config.{cjs,mjs,js}'

export default defineConfig([
  globalIgnores(['dist', 'release', 'verification', 'coverage', 'playwright-report', 'test-results']),
  {
    files: [buildConfigs, desktop, `scripts/${javascript}`, `tests/${javascript}`],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: [`tests/${javascript}`],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "CallExpression[callee.property.name='waitForFunction'] > [async=true]",
        message: 'Poll asynchronous results explicitly. A pending Promise can stop waitForFunction on the first attempt.',
      }, {
        selector: "CallExpression[callee.property.name='addInitScript'] CallExpression[callee.property.name='setItem'][arguments.0.value='lexicon-state-v1']",
        message: 'Use openSeededLibrary for initial data. A permanent initializer overwrites saved edits on reload.',
      }, {
        selector: ":matches(CallExpression[callee.property.name='waitForFunction'], CallExpression[callee.object.name='JSON'][callee.property.name='parse']) CallExpression[callee.property.name='getItem'][arguments.0.value='lexicon-state-v1']",
        message: 'Use the page fixture to read a library or wait for a specific publication. Keep raw reads for storage fault probes.',
      }],
    },
  },
  {
    files: [renderer, desktop, `scripts/${javascript}`, `scripts/${typescript}`, buildConfigs, '*.config.{ts,mts,cts}'],
    rules: {
      'max-depth': ['error', 4],
      complexity: ['error', { max: 20, variant: 'modified' }],
    },
  },
  {
    files: [renderer, desktop],
    ignores: ['src/platform/startup.ts', 'electron/main.cjs'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['tests/*.e2e.*', 'tests/library-performance.mjs', 'scripts/icons.mjs'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [typescript],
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
    files: [renderer],
    rules: { ...restrictGlobals(effects), ...importRules(), ...syntaxRules() },
  },
  {
    files: [`src/{lib,types}/${typescript}`, 'src/store/librarySession.ts'],
    rules: restrictGlobals([...effects, 'window', 'document', 'navigator', 'self']),
  },
  ...[...owners].map(file => ({ files: [file], rules: importRules(file) })),
  ...platformOwners.map(([file, allowed]) => ({
    files: [file],
    rules: restrictGlobals(effects.filter(name => name !== allowed)),
  })),
  { files: ['src/main.tsx'], rules: syntaxRules({ startup: true }) },
  { files: ['src/components/ui/lazySection.ts'], rules: syntaxRules({ loadsSections: true }) },
  {
    files: ['src/hooks/useReducedMotion.ts', 'src/platform/preferences.ts'],
    rules: syntaxRules({ readsMedia: true }),
  },
  {
    files: [renderer],
    ignores: ['src/platform/desktop.ts'],
    rules: {
      'no-restricted-properties': ['error', {
        object: 'window', property: 'lexicon', message: 'Use the desktop capability adapter.',
      }],
    },
  },
])
