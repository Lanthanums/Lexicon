import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const configPath = path.join(root, 'tsconfig.app.json')
const config = ts.readConfigFile(configPath, ts.sys.readFile)
assert.equal(config.error, undefined, 'Could not read the renderer TypeScript configuration')
const { fileNames, options, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, root, undefined, configPath)
assert.deepEqual(errors, [], 'Could not resolve the renderer TypeScript configuration')

const relative = file => path.relative(root, file).replaceAll('\\', '/')
const resolve = (specifier, importer) => ts.resolveModuleName(specifier, importer, options, ts.sys).resolvedModule?.resolvedFileName
const files = new Map(fileNames.map(file => [relative(file), file]))
const sharedContracts = ts.sys.readDirectory(path.join(root, 'shared'), ['.json']).map(relative)
const graph = new Map([...files.keys(), ...sharedContracts].map(file => [file, new Set()]))
const external = new Set()
const failures = []
const rendererPackages = /^(?:@radix-ui\/|react(?:-|$)|sonner$|recharts$|lucide-react$|clsx$|tailwind-merge$|class-variance-authority$)/
const isDomain = file => file.startsWith('src/lib/') || file.startsWith('src/types/')

for (const [name, file] of files) {
  const source = ts.createSourceFile(file, ts.sys.readFile(file), ts.ScriptTarget.Latest, true)
  visit(source)

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node.moduleSpecifier)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0])
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Worker') {
      const url = node.arguments?.[0]
      if (url && ts.isNewExpression(url) && ts.isIdentifier(url.expression) && url.expression.text === 'URL') {
        add(url.arguments?.[0])
      } else {
        failures.push(`${name} has a worker whose entry point cannot be traced`)
      }
    }
    ts.forEachChild(node, visit)
  }

  function add(node) {
    if (!node || !ts.isStringLiteralLike(node)) {
      failures.push(`${name} has a non-literal module reference`)
      return
    }
    const specifier = node.text
    if (!specifier.startsWith('.') && !specifier.startsWith('@/')) {
      const segments = specifier.split('/')
      const packageName = segments.slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
      external.add(packageName)
      if (isDomain(name) && rendererPackages.test(packageName)) failures.push(name + ' may not depend on UI package ' + packageName)
      return
    }
    if (specifier.endsWith('.css')) {
      if (isDomain(name)) failures.push(name + ' may not import stylesheets')
      return
    }
    const resolved = resolve(specifier, file)
    const target = resolved && relative(resolved)
    if (target && graph.has(target)) graph.get(name).add(target)
    else failures.push(`${name} references ${specifier} outside the renderer TypeScript graph`)
  }
}

const visited = new Set()
const active = new Set()
function walk(file) {
  if (active.has(file)) {
    const cycle = [...active].slice([...active].indexOf(file))
    failures.push(`Renderer dependency cycle: ${[...cycle, file].join(' -> ')}`)
    return
  }
  if (visited.has(file)) return
  visited.add(file)
  active.add(file)
  for (const dependency of graph.get(file)) walk(dependency)
  active.delete(file)
}
const entry = 'src/main.tsx'
const unused = () => [...graph.keys()].filter(file => !file.endsWith('.d.ts') && !visited.has(file))
walk(entry)
const unreachable = unused()
for (const file of graph.keys()) walk(file)

for (const [file, dependencies] of graph) {
  const layer = file.split('/')[1]
  const upperLayers = {
    types: ['lib', 'store', 'platform', 'pages', 'sections', 'components', 'hooks', 'App.tsx', 'main.tsx'],
    lib: ['store', 'platform', 'pages', 'sections', 'components', 'hooks', 'App.tsx', 'main.tsx'],
    platform: ['store', 'pages', 'sections', 'components', 'hooks', 'App.tsx', 'main.tsx'],
    store: ['pages', 'sections', 'components', 'hooks', 'App.tsx', 'main.tsx'],
    hooks: ['store', 'pages', 'sections', 'components', 'App.tsx', 'main.tsx'],
    components: ['store', 'pages', 'sections', 'App.tsx', 'main.tsx'],
  }[layer] ?? []
  for (const dependency of dependencies) {
    const sharedDataOutsidePlatform = dependency.startsWith('shared/') && layer !== 'platform'
    if (sharedDataOutsidePlatform || upperLayers.includes(dependency.split('/')[1])) failures.push(`${file} may not depend on ${dependency}`)
  }
}

console.log(`${files.size} renderer modules, ${sharedContracts.length} shared, ${unreachable.length} unreachable`)
if (process.argv.includes('--report')) {
  for (const [file, deps] of graph) console.log(`${file}: ${[...deps].join(', ')}`)
  console.log(`External renderer packages: ${[...external].sort().join(', ')}`)
}
for (const file of unreachable) console.error(`Unreachable renderer module: ${file}`)
for (const failure of failures) console.error(failure)
if (unreachable.length || failures.length) process.exitCode = 1
