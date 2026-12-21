import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

test('the application graph follows all entrypoints, then rejects disconnected cycles and layer violations', t => {
  // Use the project's installed parser versions. No generated file is placed in the application tree.
  const scratch = fileURLToPath(new URL('../verification/', import.meta.url))
  mkdirSync(scratch, { recursive: true })
  const root = mkdtempSync(path.join(scratch, 'graph-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function put(file: string, text: string) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  function check() {
    return spawnSync(process.execPath, ['scripts/check-architecture.mjs', '--json'], { cwd: root, encoding: 'utf8' })
  }
  put('scripts/check-architecture.mjs', readFileSync(new URL('../scripts/check-architecture.mjs', import.meta.url), 'utf8'))
  put('tsconfig.app.json', JSON.stringify({ include: ['src'], compilerOptions: {
    module: 'esnext', moduleResolution: 'bundler', paths: { '@/*': ['./src/*'] }, resolveJsonModule: true,
  } }))
  const manifest = {
    main: 'electron/main.cjs',
    scripts: { check: 'node scripts/check-architecture.mjs', build: 'node scripts/data.cjs' },
    devDependencies: {
      'reicon-react': '1', postcss: '1', typescript: '1', tsx: '1', 'js-md5': '1',
      '@radix-ui/react-dialog': '1', clsx: '1', 'tailwind-merge': '1',
    },
  }
  put('package.json', JSON.stringify(manifest))
  put('vite.config.ts', "import './scripts/notices'; import './shared/host.cjs'")
  put('shared/host.cjs', "require('node:dns/promises')")
  put('scripts/notices.ts', "import 'node:fs/promises'")
  put('scripts/data.cjs', "require('tsx/cjs/api').require('../src/lib/words.ts', __filename)")
  put('tests/probe.test.ts', "createRequire(import.meta.url)('../electron/disk.cjs')")
  put('tests/scene.e2e.mjs', "import './fixture.cjs'")
  put('tests/fixture.cjs', "require('../package.json')")
  put('src/components/ui/classNames.ts', "import { clsx } from 'clsx'; import { twMerge } from 'tailwind-merge'")
  put('src/components/ui/icons.tsx', "import Check from 'reicon-react/icons/Check'")
  put('src/components/ui/dialog.tsx', "import '@radix-ui/react-dialog'; import './classNames'; import './icons'")
  put('src/main.tsx', `import './base.css'; import('./components/ui/dialog'); import('@/pages/Home')
    const pin = <path fill="url(#abc)" style={{ border: '1px solid hsl(var(--border))' }} />
    const url = { href: '#abcdef' }`)
  put('src/base.css', "@import url('theme.css'); @import './index.css';")
  put('src/index.css', ':root { --primary: #fff } :root.dark { --primary: rgb(15 20 24) }')
  put('src/theme.css', 'body { color: var(--primary); background: hsl(var(--primary) / .3) }')
  put('src/pages/Home.tsx', "export * from '../lib/words'; import '../platform/libraryWorkers'; import '../store/library'")
  put('src/store/library.tsx', "import '../platform/dictionary'")
  put('src/platform/dictionary.ts', "import './dictionary/translation'")
  put('src/platform/dictionary/translation.ts', "import { md5 } from 'js-md5'")
  put('src/platform/libraryWorkers.ts', "new Worker(new URL('./tool.worker.ts', import.meta.url))")
  put('src/platform/tool.worker.ts', "type T = import('../types').T")
  put('src/lib/words.ts', "export type { T } from '../types'")
  put('src/types/index.ts', 'export type T = string')
  put('electron/main.cjs', "require('electron'); require('./disk.cjs'); require('../shared/host.cjs')")
  put('electron/preload.cjs', "require('electron')")
  put('electron/disk.cjs', "require('node:fs/promises'); require('../shared/limits.json')")
  put('shared/limits.json', '{}')
  const good = check()
  assert.equal(good.status, 0, good.stderr || good.stdout)
  const graph = JSON.parse(good.stdout)
  assert.deepEqual(graph.dependencies['src/pages/Home.tsx'], [
    'src/lib/words.ts', 'src/platform/libraryWorkers.ts', 'src/store/library.tsx',
  ])
  assert.deepEqual(graph.packageImports['js-md5'], ['src/platform/dictionary/translation.ts'])
  assert.deepEqual(graph.dependencies['src/platform/libraryWorkers.ts'], ['src/platform/tool.worker.ts'])
  assert.deepEqual(graph.dependencies['src/platform/tool.worker.ts'], ['src/types/index.ts'])
  assert.deepEqual(graph.dependencies['src/base.css'], ['src/index.css', 'src/theme.css'])
  assert.deepEqual(graph.dependencies['electron/disk.cjs'], ['shared/limits.json'])
  const dev = graph.development.dependencies
  assert.deepEqual(dev['vite.config.ts'], ['scripts/notices.ts', 'shared/host.cjs'])
  assert.deepEqual(dev['scripts/data.cjs'], ['src/lib/words.ts'])
  assert.deepEqual(dev['tests/probe.test.ts'], ['electron/disk.cjs'])
  assert.deepEqual(dev['tests/scene.e2e.mjs'], ['tests/fixture.cjs'])
  assert.deepEqual(dev['tests/fixture.cjs'], ['package.json'])
  assert.deepEqual(graph.packageImports['node:fs'], ['electron/disk.cjs', 'scripts/notices.ts'])
  assert.deepEqual(graph.packageImports['@radix-ui/react-dialog'], ['src/components/ui/dialog.tsx'])
  assert.deepEqual(graph.packageImports.clsx, ['src/components/ui/classNames.ts'])
  assert.ok(!graph.external.includes('tsx'))
  put('package.json', JSON.stringify({ ...manifest, dependencies: { '@radix-ui/react-slot': '1' } }))
  put('tests/probe.test.ts', "import '../src/lib/dead'; import '@radix-ui/react-slot'")
  put('src/lib/bundler.ts', "import type { Node } from 'typescript'")
  put('src/platform/wrong.ts', "import 'js-md5'")
  put('src/sections/Extra.tsx', "import('tsx/cjs/api')")
  put('src/lib/dead.ts', "export const dead = 42")
  put('src/lib/missed.js', "export const bypass = true")
  put('src/sections/testAccess.ts', "import '../../tests/fixture.cjs'")
  put('src/platform/libraryWorkers.ts', 'new Worker(configuredUrl)')
  put('src/platform/escape.ts', "new globalThis.Worker(new URL('./tool.worker.ts', import.meta.url))")
  put('scripts/extra.ts', "import './more'; import 'undeclared'")
  put('scripts/more.ts', "import './extra'; import '../tests/fixture.cjs'")
  put('tests/orphan.cjs', 'module.exports = {}')
  put('src/theme.css', "@import './base.css';")
  put('src/lib/words.ts', "import '../pages/Home'; import 'reicon-react'; import('node:fs'); import(name)")
  put('src/platform/storage.ts', "export interface Storage {}; new Worker(new URL('./tool.worker.ts', import.meta.url))")
  put('src/store/librarySession.ts', "import 'reicon-react'; import type { Storage } from '../platform/storage'")
  put('src/platform/dictionary.ts', "import './dictionary/example'; import './wrong'")
  put('src/platform/dictionary/example.ts', 'export {}')
  put('src/sections/Card.tsx', "import Check from 'reicon-react/icons/Check'; import '@/platform/dictionary'")
  put('src/sections/InlineModal.tsx', "export * from '@radix-ui/react-dialog'; import('tailwind-merge')")
  put('src/components/ui/Alternate.tsx', "import { clsx } from 'clsx'")
  put('src/store/direct.ts', "import '../platform/dictionary/example'")
  put('src/orphan.css', 'body { color: #abc; background: hsl(5 0% 20%); border: 1px solid rgba(0,0,0,.1) }')
  put('src/components/Badge.tsx', `const badge = <path fill="#1188ff" stroke={'#fff'}
    style={{ backgroundColor: '#456', 'border': '1px solid #abc' }} />
    const gradient = <stop stopColor="rgb(64 64 64)" />`)
  put('src/extra/file.ts', "import './missing'")
  put('electron/preload.cjs', "require('node:fs'); require('./disk.cjs')")
  put('electron/disk.cjs', "require('electron'); require('../shared/limits.json')")
  put('src/platform/host.ts', "import '../../shared/host.cjs'")
  put('shared/host.cjs', "require('electron')")
  put('electron/a.cjs', "require('./b.cjs')")
  put('electron/b.cjs', "require('./a.cjs')")
  const bad = check()
  assert.equal(bad.status, 1)
  const rejected = JSON.parse(bad.stdout)
  assert.deepEqual(rejected.dependencies['src/lib/words.ts'], ['src/pages/Home.tsx'])
  assert.deepEqual(rejected.dependencies['src/platform/escape.ts'], ['src/platform/tool.worker.ts'])
  assert.deepEqual(rejected.packageImports['@radix-ui/react-dialog'], [
    'src/components/ui/dialog.tsx', 'src/sections/InlineModal.tsx',
  ])
  assert.deepEqual(rejected.packageImports['@radix-ui/react-slot'], ['tests/probe.test.ts'])
  assert.deepEqual(rejected.packageImports['js-md5'], ['src/platform/dictionary/translation.ts', 'src/platform/wrong.ts'])
  const failures = rejected.failures.join('\n')
  for (const message of [
    'Unused UI dependency: @radix-ui/react-slot', 'Unused adapter dependency: js-md5',
    'src/lib/bundler.ts cannot import typescript in lib',
    'src/sections/Extra.tsx cannot import tsx/cjs/api in sections',
    'src/platform/wrong.ts cannot import js-md5 in platform (use src/platform/dictionary/translation.ts)',
    'Unreachable module: src/lib/dead.ts', 'src/lib/missed.js is outside tsconfig.app.json',
    'Unreachable module: tests/orphan.cjs', 'Dependency cycle: scripts/extra.ts',
    'scripts/more.ts may not depend on tests/fixture.cjs', 'scripts/extra.ts cannot import undeclared',
    'src/sections/testAccess.ts may not depend on tests/fixture.cjs',
    'Dependency cycle: src/pages/Home.tsx -> src/lib/words.ts -> src/pages/Home.tsx',
    'src/platform/libraryWorkers.ts has an untraceable worker',
    'src/platform/escape.ts must use the platform worker lifecycle',
    'Dependency cycle: src/base.css', 'Dependency cycle: electron/a.cjs', 'Unreachable module: src/orphan.css',
    'Unknown layer for src/extra/file.ts', 'references ./missing outside', 'src/lib/words.ts may not depend on src/pages/Home.tsx',
    'cannot import UI package reicon-react', 'cannot import node:fs in lib', 'non-literal module reference',
    'src/platform/storage.ts must use the platform worker lifecycle',
    'src/sections/Card.tsx may not depend on src/platform/dictionary.ts',
    'src/store/direct.ts may not depend on src/platform/dictionary/example.ts',
    'src/store/librarySession.ts may not depend on src/platform/storage.ts',
    'src/store/librarySession.ts cannot import UI package', 'src/sections/Card.tsx must use the shared icon frame',
    'src/sections/InlineModal.tsx must use shared controls', 'src/sections/InlineModal.tsx must merge classes',
    'src/components/ui/Alternate.tsx must merge classes',
    'electron/preload.cjs cannot import node:fs', 'electron/preload.cjs may not depend on electron/disk.cjs',
    'electron/disk.cjs cannot import electron',
    'src/platform/host.ts may not depend on shared/host.cjs', 'shared/host.cjs cannot import electron',
    'src/orphan.css must use theme colors for #abc', 'must use theme colors for hsl(5 0% 20%)',
    'must use theme colors for 1px solid rgba(0,0,0,.1)',
    'src/components/Badge.tsx must use theme colors for #1188ff', 'must use theme colors for #fff',
    'must use theme colors for #456', 'must use theme colors for 1px solid #abc',
    'must use theme colors for rgb(64 64 64)',
  ]) assert.ok(failures.includes(message), message + '\n' + failures)
})

test('desktop packaging includes every host module and shared data contract', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  const files: string[] = manifest.build.files
  const assets = [manifest.build.win.icon, 'LICENSE', 'docs/THIRD_PARTY_NOTICES.md']
  for (const file of assets) assert.ok(existsSync(path.join(root, file)), file)
  const entries = [
    'dist/index.html', 'dist/assets/sample.js', 'dist/THIRD_PARTY_NOTICES.txt', 'dist/wordnet/manifest.json',
    manifest.main, 'electron/preload.cjs', ...assets,
  ]
  for (const folder of ['shared', 'electron']) {
    for (const file of readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })) {
      if (file.isFile()) entries.push(path.relative(root, path.join(file.parentPath, file.name)).split(path.sep).join('/'))
    }
  }
  for (const entry of entries) {
    assert.ok(files.some(pattern => path.posix.matchesGlob(entry, pattern)), entry)
    assert.ok(!files.some(pattern => pattern.startsWith('!') && path.posix.matchesGlob(entry, pattern.slice(1))), entry)
  }
})

test('governance topics cover the decision log and only reference recorded batches', () => {
  const log = readFileSync(new URL('../docs/GOVERNANCE.md', import.meta.url), 'utf8')
  const batches = Array.from(log.matchAll(/^### +(\d+)\b/gm), m => Number(m[1]))
  assert.ok(batches.length)
  batches.forEach((n, i) => assert.equal(n, i + 1, 'decision log must be consecutive at ' + n))

  const topics = log.split(/\r?\n\r?\n/).find(table => table.includes('|关联批次|'))
  assert.ok(topics, 'missing topic index')
  const index = new Set<number>()
  for (const [, list] of topics.matchAll(/^\|[^|\r\n]+\| *(\d[^|\r\n]*)\|/gm)) {
    for (const item of list.split('、')) {
      const range = /^(\d+)(?:–(\d+))?$/.exec(item.trim())
      assert.ok(range, 'invalid batch reference ' + item)
      const start = Number(range[1])
      const end = Number(range[2] ?? range[1])
      assert.ok(1 <= start && start <= end && end <= batches.length, 'unknown batch range ' + item)
      for (let n = start; n <= end; n++) index.add(n)
    }
  }
  assert.deepEqual(batches.filter(n => !index.has(n)), [], 'decisions missing from topic index')
})

test('project guides link to live documents, headings, modules and npm commands', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const { scripts } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  const guides = ['AGENTS.md', 'README.md', 'README_zh.md', 'docs/ARCHITECTURE.md', 'docs/STRUCTURE.md',
    'docs/STARTUP.md', 'docs/GOVERNANCE.md', 'docs/MEMORY_SCHEDULING.md']
  const headings = new Map<string, Set<string>>()
  for (const guide of guides) {
    const file = path.join(root, guide)
    const text = readFileSync(file, 'utf8')
    for (const [, href] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|mailto:)/.test(href)) continue
      const [target, anchor] = href.split('#')
      const dest = target ? path.resolve(path.dirname(file), target) : file
      assert.ok(existsSync(dest), guide + ' links to ' + href)
      if (!anchor || !dest.endsWith('.md')) continue
      if (!headings.has(dest)) {
        const titles = readFileSync(dest, 'utf8').matchAll(/^#{1,6} +(.+)$/gm)
        headings.set(dest, new Set(Array.from(titles, ([, title]) =>
          title.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'))))
      }
      assert.ok(headings.get(dest)!.has(decodeURIComponent(anchor)), guide + ' links to ' + href)
    }
    if (guide === 'docs/GOVERNANCE.md') continue // Historical records can name retired modules and scripts.
    for (const [, script] of text.matchAll(/\bnpm run ([\w:-]+)/g)) {
      assert.ok(Object.hasOwn(scripts, script), guide + ' runs ' + script)
    }
    for (const [, ref] of text.matchAll(/`(?:node )?((?:[\w.-]+\/)+[\w.-]+\.(?:[cm]?[jt]sx?|css|yml|json))(?=[ `])/g)) {
      if (ref.startsWith('backups/')) continue
      assert.ok(existsSync(path.join(root, ref)) || existsSync(path.join(root, 'src', ref)), guide + ' cites ' + ref)
    }
  }
})

test('browser and desktop waitForFunction checks must evaluate synchronous conditions', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const sample = [
    'page.waitForFunction(async () => await ready())',
    'page.waitForFunction(async function () { return await ready() })',
    'page.waitForFunction(() => document.title === "ready")',
    'page.evaluate(async () => await ready())',
  ].join('\n')
  for (const filePath of ['tests/browser.e2e.mjs', 'tests/backup.e2e.cjs']) {
    const [report] = await lint.lintText(sample, { filePath })
    const blocked = report.messages.filter(message => message.ruleId === 'no-restricted-syntax')
    assert.deepEqual(blocked.map(message => message.line), [1, 2], filePath)
  }
})

test('snapshot waits and parsed reads belong to the fixture while raw fault probes remain possible', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const sample = [
    "page.waitForFunction(() => localStorage.getItem('lexicon-state-v1'))",
    "page.evaluate(() => JSON.parse(window.localStorage.getItem('lexicon-state-v1')))",
    "page.evaluate(() => localStorage.getItem('lexicon-state-v1'))",
    "page.waitForFunction(() => JSON.parse(localStorage.getItem('lexicon-daily-today')))",
    "waitForSnapshot(page, 'mirror', state => state.snapshotAt > 0)",
  ].join('\n')
  for (const filePath of ['tests/loading.e2e.mjs', 'tests/backup.e2e.cjs']) {
    const [report] = await lint.lintText(sample, { filePath })
    const blocked = report.messages.filter(message => message.ruleId === 'no-restricted-syntax')
    assert.deepEqual(blocked.map(message => message.line), [1, 2], filePath)
  }
})

test('browser scenarios cannot leave an automatic library overwrite on every reload', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const sample = [
    "await page.addInitScript(() => localStorage.setItem('lexicon-state-v1', data))",
    "page.addInitScript(function () { window.localStorage.setItem('lexicon-state-v1', raw) })",
    "await page.addInitScript(() => localStorage.setItem('lexicon-daily-today', raw))",
    'await openSeededLibrary(page, origin, data)',
  ].join('\n')
  const [report] = await lint.lintText(sample, { filePath: 'tests/quiz.e2e.mjs' })
  const blocked = report.messages.filter(message => message.ruleId === 'no-restricted-syntax')
  assert.deepEqual(blocked.map(message => message.line), [1, 2])
})

test('new features and adapters must go through the platform owners for effects', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const attempts = [
    ['lazy', "import { lazy as unsafeLoad } from 'react'"],
    ['lazy', 'React.lazy(load)'],
    ['fetch', "fetch('url')"],
    ['fetch', "window.fetch('url')"],
    ['fetch', "self.fetch('url')"],
    ['worker', "new Worker('file')"],
    ['worker', "new globalThis.Worker('file')"],
    ['storage', "localStorage.getItem('key')"],
    ['session', 'window.sessionStorage.clear()'],
    ['bridge', 'window.lexicon?.openDataFolder()'],
  ]
  const text = attempts.map(([, code]) => code).join('\n')
  for (const [filePath, allowed] of [
    ['src/components/ui/lazySection.ts', 'lazy'],
    ['src/platform/futureProvider.ts', 'none'],
    ['src/pages/Future.tsx', 'none'],
    ['src/platform/new.mts', 'none'],
    ['src/platform/lexicalTransport.ts', 'fetch'],
    ['src/platform/libraryWorkers.ts', 'worker'],
    ['src/platform/desktop.ts', 'bridge'],
    ['src/platform/preferences.ts', 'storage'],
    ['src/platform/dailyWord.ts', 'storage'],
    ['src/platform/librarySnapshots.ts', 'storage'],
  ]) {
    const [report] = await lint.lintText(text, { filePath })
    const blocked = new Set(report.messages.filter(m => m.ruleId?.startsWith('no-restricted-')).map(m => m.line))
    for (const [index, [capability, code]] of attempts.entries()) {
      assert.equal(blocked.has(index + 1), capability !== allowed, `${filePath} tried ${code}`)
    }
  }
})

test('only desktop adapters can take a raw reference to the bridge', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const probe = [
    "import { getDesktopBridge as host } from '@/platform/desktop'",
    "import { getDesktopBridge as local } from '../platform/desktop.js'",
    "import { openDesktopDataFolder, isDesktop } from '@/platform/desktop'",
    "const hostModule = import('@/platform/desktop')",
    "import { getDesktopBridge as vendor } from '@mock/desktop'",
  ].join('\n')
  for (const filePath of ['src/sections/Settings.tsx', 'src/platform/other.ts', 'src/store/library.tsx',
    'src/platform/preferences.ts', 'src/platform/librarySnapshots.ts']) {
    const [report] = await lint.lintText(probe, { filePath })
    const adapter = ['src/platform/preferences.ts', 'src/platform/librarySnapshots.ts'].includes(filePath)
    const blocked = report.messages.filter(m => m.ruleId?.startsWith('no-restricted-')).map(m => m.line)
    assert.deepEqual(blocked, adapter ? [4] : [1, 2, 4], filePath)
  }
})

test('only openLibrary receives recovery writes and only startup loads the adapters lazily', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const probe = [
    "import { libraryRecovery } from '@/platform/librarySnapshots'",
    "import { watchLibrarySaves } from '../platform/librarySnapshots.js'",
    "import { librarySnapshots, downloadBackup } from '@/platform/librarySnapshots'",
    "const boot = import('@/platform/librarySnapshots')",
    "import { createLibrarySnapshots } from '@/platform/librarySnapshots'",
    "export * from '@/platform/librarySnapshots'",
    "const groups = import('@/lib/grouping')",
    "const start = import('@/store/openLibrary')",
    "import { openLibrary } from '@/store/openLibrary'",
  ].join('\n')
  for (const [filePath, expected] of [
    ['src/sections/DataTransfer.tsx', [1, 2, 4, 5, 6, 7, 8, 9]],
    ['src/store/library.tsx', [1, 2, 4, 5, 6, 7, 8]],
    ['src/store/openLibrary.ts', [4, 5, 6, 7, 8, 9]],
    ['src/main.tsx', [1, 2, 5, 6, 7, 9]],
  ] as const) {
    const [report] = await lint.lintText(probe, { filePath })
    const blocked = report.messages.filter(m => m.ruleId?.startsWith('no-restricted-')).map(m => m.line)
    assert.deepEqual([...new Set(blocked)], expected, filePath)
  }
})

test('component templates target the active theme, stylesheet and shared controls', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const { tailwind, aliases } = JSON.parse(readFileSync(path.join(root, 'components.json'), 'utf8'))
  assert.equal(tailwind.config, 'tailwind.config.js')
  assert.equal(tailwind.css, 'src/index.css')
  assert.equal(aliases.ui, '@/components/ui')
  assert.equal(aliases.utils, `${aliases.ui}/classNames`)
  // Load with plain Node so the CSS toolchain cannot mask a mismatched module format.
  const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import config from './tailwind.config.js'
    import assert from 'node:assert/strict'
    assert.ok(config.content.some(pattern => pattern.includes('src/')))
    assert.ok(config.theme.extend.colors)
  `], { cwd: root, encoding: 'utf8' })
  assert.equal(probe.status, 0, probe.stderr)
})

test('root build configurations use the same JavaScript checks as Node scripts', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  for (const filePath of ['tailwind.config.js', 'postcss.config.js', 'eslint.config.js']) {
    const [report] = await lint.lintText('export default { plugins: [missingPlugin] }', { filePath })
    assert.deepEqual(report.messages.map(message => message.ruleId), ['no-undef'], filePath)
  }
})

test('JavaScript tools only receive CommonJS bindings in CommonJS files', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  for (const filePath of ['tailwind.config.js', 'scripts/data.mjs', 'electron/reader.cjs']) {
    const [report] = await lint.lintText("module.exports = require('./settings')", { filePath })
    const missing = report.messages.filter(message => message.ruleId === 'no-undef')
    assert.equal(missing.length, filePath.endsWith('.cjs') ? 0 : 2, filePath)
  }
})

test('production control flow stays within four nested blocks per function', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  for (const filePath of [
    'src/lib/entryPlan.ts', 'src/sections/Management.tsx', 'src/platform/helper.mts', 'src/lib/domain.cts',
    'shared/dictionaryProxy.cjs', 'electron/reader.mjs', 'electron/start.js',
  ]) {
    const sample = `function read(items) {
      for (const item of items) {
        if (item.ready) {
          for (const field of item.fields) {
            if (field.ready) {
              if (field.visible) return field
            }
          }
        }
      }
    }`
    const [report] = await lint.lintText(sample, { filePath })
    const violations = report.messages.filter(message => message.ruleId === 'max-depth')
    assert.deepEqual(violations.map(message => message.line), [6], filePath)
  }
})

test('production and build functions cap decisions while treating a switch as one branch', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const paths = Array.from({ length: 20 }, (_, i) => `if (n === ${i}) return ${i}`)
  const cases = Array.from({ length: 24 }, (_, i) => `case ${i}: return ${i}`)
  const sample = `
    function atLimit(n) { ${paths.slice(1).join('\n')} }
    function overLimit(n) { ${paths.join('\n')} }
    function lookup(n) { switch (n) { ${cases.join('\n')} } }
  `
  for (const filePath of [
    'src/lib/entryPlan.ts', 'src/sections/Management.tsx', 'src/platform/helper.mts',
    'electron/main.cjs', 'scripts/check-architecture.mjs', 'scripts/dev.ts',
    'tailwind.config.js', 'vite.config.ts',
  ]) {
    const [report] = await lint.lintText(sample, { filePath })
    assert.equal(report.fatalErrorCount, 0, filePath)
    const violations = report.messages.filter(message => message.ruleId === 'complexity')
    assert.equal(violations.length, 1, filePath)
    assert.match(violations[0].message, /overLimit.*21/, filePath)
  }
})

test('only the startup profilers can write production console logs', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  for (const [filePath, allowed] of [
    ['src/platform/startup.ts', true],
    ['electron/main.cjs', true],
    ['electron/snapshot.cjs', false],
    ['electron/worker.mjs', false],
    ['electron/storage.js', false],
    ['src/platform/dictionary/translation.ts', false],
    ['src/components/ui/button.tsx', false],
    ['src/lib/example.ts', false],
  ] as const) {
    const [report] = await lint.lintText('console.info(value)', { filePath })
    assert.equal(report.messages.some(message => message.ruleId === 'no-console'), !allowed, filePath)
  }
})

test('reconciliation and drop preview construction stay with their respective owners', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  for (const [filePath, prefix, blockedLines] of [
    ['src/lib/state.ts', '.', [1, 3, 5, 7]],
    ['src/lib/libraryEdits.ts', '.', [3, 6]],
    ['src/lib/managementView.ts', '.', [1, 5, 6, 7]],
    ['src/lib/grouping.ts', '.', [1, 3, 5, 6, 7]],
    ['src/sections/Management.tsx', '@/lib', [1, 3, 5, 6, 7]],
    ['src/store/librarySession.ts', '../lib', [1, 3, 5, 6, 7]],
  ] as const) {
    const [report] = await lint.lintText(
      `import { repairRelations as fix } from '${prefix}/relations'
import { readRelation } from '${prefix}/relations'
import { createDropPreview as preview } from '${prefix}/grouping'
import { dropKindAt } from '${prefix}/grouping'
import { archiveDissolvedRelations } from '${prefix}/relations'
import { restoreValidatedRelations } from '${prefix}/relations'
import { validateLibraryTables as validate } from '${prefix}/state'`,
      { filePath },
    )
    const blocked = report.messages.filter(m => m.ruleId === 'no-restricted-imports').map(m => m.line)
    assert.deepEqual(blocked, blockedLines, filePath)
  }
})

test('only session transactions may publish library changes or call mutable draft operations', async () => {
  const lint = new ESLint({ cwd: fileURLToPath(new URL('..', import.meta.url)) })
  const opener = 'src/store/openLibrary.ts'
  const session = 'src/store/librarySession.ts'
  const editor = 'src/lib/managementEdits.ts'
  const worker = 'src/platform/libraryWorkers.ts'
  const cases: [owner: string | null, source: string][] = [
    [opener, "import { createLibrarySession } from '@/store/librarySession'"],
    [worker, "import { isDecodedSnapshot as trustRows } from '../lib/state.js'"],
    ['*', "import { decodeLibrary, normalizeState } from '@/lib/state'"],
    [session, "import { editLibrary as mutate } from '@/lib/libraryEdits'"],
    [session, "import { editLibrary as write } from '@/lib/libraryEdits.js'"],
    [session, "import { recordSuggestion as append } from '../lib/learn.js'"],
    [null, "export { saveEntryBatch } from '../lib/batchEntry.js'"],
    [null, "const transaction = import('@/lib/grouping.js')"],
    [null, 'const directLoad = require(`../lib/relations.js`)'],
    ['*', "import { matchesPreview as preview } from '@/lib/libraryEdits.js'"],
    ['*', "import * as independent from '@external/learn.js'"],
    [session, "import { finalizeLibraryDraft as publish } from '@/lib/libraryEdits'"],
    [session, "import { applyClusters, replaceDefinition } from '../lib/libraryEdits.ts'"],
    [session, "import { saveEntryBatch } from '@/lib/batchEntry'"],
    [session, "import { saveManagementEdits } from '@/lib/managementEdits'"],
    [session, "import { mergeGroups } from '@/lib/grouping'"],
    [session, "import { recordReviews } from '@/lib/memorySchedule'"],
    [session, "import { recordSuggestion } from '@/lib/learn'"],
    [session, "import { changeProviders } from '@/lib/dictionaryProviders'"],
    [editor, "import { saveGroup } from '@/lib/grouping'"],
    [null, "import { insertPlanned } from '@/lib/batchEntry'"],
    [session, "import * as writes from '@/lib/libraryEdits'"],
    [null, "export * from '@/lib/libraryEdits'"],
    [null, "export { saveEntryBatch } from '@/lib/batchEntry'"],
    [null, "const edits = import('@/lib/libraryEdits')"],
    [null, "const legacy = require('../lib/libraryEdits')"],
    [null, 'const lazy = import(`@/lib/grouping`)'],
    [null, 'const group = require(`../lib/grouping`)'],
    ['*', "import { matchesPreview, StaleDefinition, type ClusterPreview } from '@/lib/libraryEdits'"],
    ['*', "import { type LibraryImportResult } from '@/store/librarySession'"],
    ['*', "import { moveMember, editableWord } from '@/lib/managementEdits'"],
    ['*', "import { dropKindAt } from '@/lib/grouping'"],
    ['*', "import { dictionarySettings } from '@/lib/dictionaryProviders'"],
    ['*', "const page = import('@/sections/Management')"],
    ['*', "import * as external from '@vendor/grouping'"],
    ['*', "import { recordReviews as externalReviews } from 'memorySchedule'"],
    ['*', "const packageImport = import('vendor/libraryEdits')"],
    ['*', "const library = require(`@vendor/relations`)"],
    [session, "import { mergeGroups as merge } from '../../lib/grouping.ts'"],
    [null, "const direct = import('./learn.ts')"],
  ]
  const sample = cases.map(([, source]) => source).join('\n')
  for (const filePath of ['src/sections/NewScreen.tsx', 'src/platform/adapter.ts', 'src/store/library.tsx', opener, session, editor, worker]) {
    const [report] = await lint.lintText(sample, { filePath })
    const blocked = new Set(report.messages
      .filter(message => message.ruleId?.startsWith('no-restricted-'))
      .map(message => message.line))
    for (const [index, [owner, snippet]] of cases.entries()) {
      assert.equal(blocked.has(index + 1), owner !== '*' && owner !== filePath, filePath + ' tried ' + snippet)
    }
  }
})
