import assert from 'node:assert/strict'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(ts.sys.readFile(path.join(root, 'package.json')))
const configPath = path.join(root, 'tsconfig.app.json')
const config = ts.readConfigFile(configPath, ts.sys.readFile)
assert.equal(config.error, undefined, 'Could not read the renderer TypeScript configuration')
const { fileNames, options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root, undefined, configPath)
assert.deepEqual(errors, [], 'Could not resolve the renderer TypeScript configuration')

const relative = file => path.relative(root, file).replaceAll('\\', '/')
const list = (folder, extensions) => ts.sys.readDirectory(path.join(root, folder), extensions)
const styles = list('src', ['.css'])
const desktop = list('electron', ['.cjs', '.js', '.mjs'])
const shared = list('shared', ['.json', '.cjs'])
const code = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const configs = ts.sys.readDirectory(root, code, undefined, ['*.config.*'], 1)
const tests = list('tests', code)
const application = [...fileNames, ...styles, ...desktop, ...shared]
const development = [...configs, ...tests, ...list('scripts', [...code, '.json']), path.join(root, 'package.json')]
const files = [...application, ...development]
const graph = new Map(files.map(file => [relative(file), new Set()]))
const entries = ['src/main.tsx', manifest.main, 'electron/preload.cjs']
const packages = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }))
const developmentEntries = new Set([
  'package.json', ...configs.map(relative),
  ...tests.map(relative).filter(name => /^tests\/[^/]+\.(test\.ts|e2e\.[cm]js)$/.test(name) ||
    name === 'tests/library-performance.mjs'),
])
for (const command of Object.values(manifest.scripts ?? {})) {
  for (const [, file] of command.matchAll(/\b(?:node|tsx)\s+(scripts\/[\w./-]+\.[cm]?[jt]s)\b/g)) {
    developmentEntries.add(file)
  }
}
const external = new Set()
const importers = new Map()
const failures = []
for (const file of list('src', code)) {
  if (!graph.has(relative(file))) failures.push(`${relative(file)} is outside tsconfig.app.json`)
}

// Raw palette values live in theme custom properties. System colors and alpha masks stay local.
const literalColor = /(?:^|[\s,(])(?:#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\(\s*[-+.\d])/i
const colorProperty = /(?:^(?:fill|stroke|background|border|outline|boxShadow|textShadow|color)$|Color$)/
function checkColor(file, value) {
  // A local SVG paint server such as url(#abc) is an identifier, even if it looks like a hex color.
  if (literalColor.test(value.replace(/\burl\([^)]*\)/gi, ''))) {
    failures.push(`${relative(file)} must use theme colors for ${value}`)
  }
}

const layers = {
  types: [],
  lib: ['types'],
  platform: ['types', 'lib', 'shared'],
  store: ['types', 'lib', 'platform'],
  hooks: ['types', 'lib', 'platform'],
  components: ['types', 'lib', 'platform', 'hooks'],
  sections: ['types', 'lib', 'platform', 'hooks', 'store', 'components'],
  pages: ['types', 'lib', 'platform', 'hooks', 'store', 'components', 'sections'],
  shell: ['types', 'lib', 'platform', 'hooks', 'store', 'components', 'sections', 'pages'],
  electron: ['shared', 'host'],
  shared: [],
  host: ['shared'],
  config: ['scripts', 'shared', 'host'],
  scripts: ['lib', 'types', 'shared', 'config'],
  tests: ['lib', 'types', 'platform', 'store', 'hooks', 'components', 'sections', 'pages', 'electron', 'shared', 'host', 'config', 'scripts'],
}
function layerOf(file) {
  const [folder, subfolder, child] = file.split('/')
  if (!subfolder) return 'config'
  if (folder === 'shared' && file.endsWith('.cjs')) return 'host'
  return folder === 'src' ? (child ? subfolder : 'shell') : folder
}

const session = 'src/store/librarySession.ts'
const uiPackage = /^(?:@radix-ui\/|react(?:-|$)|sonner$|recharts$|reicon-react$|lucide-react$|clsx$|tailwind-merge$|class-variance-authority$|@fontsource)/

// devDependencies lists both build tools and bundled packages. Each non-UI
// renderer dependency needs a runtime owner.
const adapterPackages = new Map([['js-md5', 'src/platform/dictionary/translation.ts']])

function checkPackage(file, specifier) {
  const pkg = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
  if (!importers.has(pkg)) importers.set(pkg, new Set())
  importers.get(pkg).add(file)
  const layer = layerOf(file)
  if (['scripts', 'tests', 'config'].includes(layer)) {
    if (!isBuiltin(specifier) && !packages.has(pkg)) failures.push(`${file} cannot import ${specifier} in ${layer}`)
    return
  }
  external.add(pkg)
  if (layer === 'electron' || layer === 'host') {
    // Sandboxed preload has no Node filesystem access. Only the two entries own Electron.
    if (specifier === 'electron' && entries.includes(file)) return
    if (file !== 'electron/preload.cjs' && isBuiltin(specifier)) return
  } else if (!isBuiltin(specifier) && pkg !== 'electron' && packages.has(pkg)) {
    checkRendererPackage(file, layer, pkg, specifier)
    return
  }
  failures.push(`${file} cannot import ${specifier} in ${layer}`)
}

function checkRendererPackage(file, layer, pkg, specifier) {
  const outsideUI = ['lib', 'types', 'platform'].includes(layer) || file === session
  const ui = uiPackage.test(pkg)
  const owner = adapterPackages.get(pkg)
  if (outsideUI && (ui || specifier.endsWith('.css'))) {
    failures.push(file + ' cannot import UI package ' + pkg + ' in ' + layer)
  } else if (!ui && owner !== file) {
    const reason = owner ? 'use ' + owner : 'no renderer owner'
    failures.push(`${file} cannot import ${specifier} in ${layer} (${reason})`)
  } else if (pkg.startsWith('@radix-ui/') && !file.startsWith('src/components/ui/')) {
    failures.push(file + ' must use shared controls in components/ui for ' + pkg)
  } else if (['clsx', 'tailwind-merge'].includes(pkg) && file !== 'src/components/ui/classNames.ts') {
    failures.push(file + ' must merge classes through cn in components/ui/classNames')
  } else if (pkg === 'reicon-react' && file !== 'src/components/ui/icons.tsx') {
    failures.push(file + ' must use the shared icon frame in components/ui/icons')
  }
}

function resolvePath(file, specifier) {
  return specifier.startsWith('@/') ? path.join(root, 'src', specifier.slice(2)) : path.resolve(path.dirname(file), specifier)
}

function add(file, specifier) {
  const name = relative(file)
  if (!specifier) {
    failures.push(`${name} has a non-literal module reference`)
    return
  }
  if (!specifier.startsWith('.') && !specifier.startsWith('@/')) {
    checkPackage(name, specifier)
    return
  }
  const layer = layerOf(name)
  const direct = layer === 'electron' || /\.(?:css|json|[cm]js)$/.test(specifier)
  const resolved = direct
    ? resolvePath(file, specifier)
    : ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule?.resolvedFileName
  const target = resolved && relative(resolved)
  if (!target || !graph.has(target)) {
    failures.push(`${name} references ${specifier} outside the application graph`)
    return
  }
  graph.get(name).add(target)
  checkDependency(name, layer, target)
}

// Record forbidden edges too so that reachability and cycle reports stay complete.
function checkDependency(name, layer, target) {
  const other = layerOf(target)
  const restrictedStyle = target.endsWith('.css') && ['types', 'lib', 'platform', 'store'].includes(layer)
  const outsideSession = name === session && !['lib', 'types'].includes(other)
  const bypassesDictionary = layer !== 'platform' && layer !== 'tests' && (
    target.startsWith('src/platform/dictionary/') || (target === 'src/platform/dictionary.ts' && layer !== 'store')
  )
  if (restrictedStyle || outsideSession || bypassesDictionary || entries.includes(target) || name === 'electron/preload.cjs' ||
      (layer !== other && !layers[layer]?.includes(other))) {
    failures.push(`${name} may not depend on ${target}`)
  }
}

function loadsModule(target) {
  if (target.kind === ts.SyntaxKind.ImportKeyword) return true
  if (ts.isIdentifier(target)) return target.text === 'require'
  if (ts.isCallExpression(target)) {
    return ts.isIdentifier(target.expression) && target.expression.text === 'createRequire'
  }
  // The offline WordNet build uses require('tsx/cjs/api').require(file, __filename).
  return ts.isPropertyAccessExpression(target) && target.name.text === 'require' &&
    ts.isCallExpression(target.expression) && ts.isIdentifier(target.expression.expression) &&
    target.expression.expression.text === 'require'
}

function constructsWorker(target) {
  if (ts.isIdentifier(target)) return target.text === 'Worker'
  return ts.isPropertyAccessExpression(target) && target.name.text === 'Worker' &&
    ts.isIdentifier(target.expression) && ['window', 'self', 'globalThis'].includes(target.expression.text)
}

for (const file of files) {
  if (!Object.hasOwn(layers, layerOf(relative(file)))) failures.push(`Unknown layer for ${relative(file)}`)
  if (file.endsWith('.json')) continue
  const text = ts.sys.readFile(file)
  if (file.endsWith('.css')) {
    const sheet = postcss.parse(text, { from: file })
    sheet.walkDecls(decl => {
      const theme = relative(file) === 'src/index.css' && [':root', ':root.dark'].includes(decl.parent.selector)
      if (!theme || !decl.prop.startsWith('--')) checkColor(file, decl.value)
    })
    sheet.walkAtRules('import', rule => {
      const target = /^(?:url\(\s*)?["']?([^"')\s]+)/.exec(rule.params)?.[1]
      add(file, target && !target.startsWith('@/') && !target.startsWith('.') ? './' + target : target)
    })
    continue
  }
  const name = relative(file)
  const renderer = name.startsWith('src/')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const literal = node => add(file, node && ts.isStringLiteralLike(node) ? node.text : undefined)

  function inspectRenderer(node) {
    if ((ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) && colorProperty.test(node.name.text)) {
      const input = node.initializer
      const value = input && ts.isJsxExpression(input) ? input.expression : input
      if (value && ts.isStringLiteralLike(value)) checkColor(file, value.text)
    } else if (ts.isNewExpression(node) && constructsWorker(node.expression)) {
      if (name !== 'src/platform/libraryWorkers.ts') {
        failures.push(name + ' must use the platform worker lifecycle')
      }
      const url = node.arguments?.[0]
      if (url && ts.isNewExpression(url) && ts.isIdentifier(url.expression) && url.expression.text === 'URL') {
        literal(url.arguments?.[0])
      } else {
        failures.push(`${name} has an untraceable worker`)
      }
    }
  }

  function visit(node) {
    if (renderer) inspectRenderer(node)
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) literal(node.moduleSpecifier)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      literal(node.argument.literal)
    } else if (ts.isExternalModuleReference(node)) {
      literal(node.expression)
    } else if (ts.isCallExpression(node) && loadsModule(node.expression)) {
      literal(node.arguments[0])
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const visited = new Set()
const active = new Set()
function walk(file) {
  if (active.has(file)) {
    const cycle = [...active].slice([...active].indexOf(file))
    failures.push(`Dependency cycle: ${[...cycle, file].join(' -> ')}`)
    return
  }
  if (visited.has(file)) return
  visited.add(file)
  active.add(file)
  for (const dependency of graph.get(file)) walk(dependency)
  active.delete(file)
}
// Test imports must never make an unused application module appear reachable.
const unreachable = []
function checkRoots(roots, sources) {
  for (const entry of roots) {
    if (graph.has(entry)) walk(entry)
    else failures.push(`Missing entry: ${entry}`)
  }
  for (const file of sources.map(relative)) {
    if (!/\.d\.[cm]?ts$/.test(file) && !visited.has(file)) unreachable.push(file)
  }
}
checkRoots(entries, application)
for (const pkg of packages) {
  const owner = adapterPackages.get(pkg)
  if (!owner && !uiPackage.test(pkg)) continue
  const consumers = [...(importers.get(pkg) ?? [])]
  if (!consumers.some(name => visited.has(name) && (owner ? name === owner : name.startsWith('src/')))) {
    const kind = owner ? 'adapter' : 'UI'
    failures.push(`Unused ${kind} dependency: ${pkg}`)
  }
}
checkRoots(developmentEntries, development)
for (const file of unreachable) failures.push(`Unreachable module: ${file}`)
for (const file of graph.keys()) walk(file) // Also detect cycles isolated from the entries.

if (process.argv.includes('--json')) {
  const dependencies = sources => Object.fromEntries(sources.map(relative).map(name => [name, [...graph.get(name)].sort()]))
  console.log(JSON.stringify({
    entries, dependencies: dependencies(application), external: [...external].sort(), failures,
    development: { entries: [...developmentEntries].sort(), dependencies: dependencies(development) },
    packageImports: Object.fromEntries([...importers].map(([pkg, files]) => [pkg, [...files].sort()])),
  }, null, 2))
} else {
  console.log(`${fileNames.length} renderer modules, ${styles.length} styles, ${desktop.length} desktop, ${shared.length} shared, ${development.length} development, ${unreachable.length} unreachable`)
  if (process.argv.includes('--report')) {
    for (const [file, deps] of graph) console.log(`${file}: ${[...deps].join(', ')}`)
    console.log(`External imports: ${[...external].sort().join(', ')}`)
    for (const [pkg, files] of importers) console.log(`${pkg} imported by ${[...files].sort().join(', ')}`)
  }
  for (const failure of failures) console.error(failure)
}
if (failures.length) process.exitCode = 1
