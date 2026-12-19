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
const shared = list('shared', ['.json'])
const files = [...fileNames, ...styles, ...desktop, ...shared]
const graph = new Map(files.map(file => [relative(file), new Set()]))
const entries = ['src/main.tsx', manifest.main, 'electron/preload.cjs']
const packages = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }))
const external = new Set()
const failures = []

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
  electron: ['shared'],
  shared: [],
}
function layerOf(file) {
  const [folder, subfolder, child] = file.split('/')
  return folder === 'src' ? (child ? subfolder : 'shell') : folder
}

const session = 'src/store/librarySession.ts'
const uiPackage = /^(?:@radix-ui\/|react(?:-|$)|sonner$|recharts$|reicon-react$|lucide-react$|clsx$|tailwind-merge$|class-variance-authority$|@fontsource)/

function checkPackage(file, specifier) {
  const pkg = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
  external.add(pkg)
  const layer = layerOf(file)
  if (layer === 'electron') {
    // Sandboxed preload has no Node filesystem access. Only the two entries own Electron.
    if (specifier === 'electron' && entries.includes(file)) return
    if (file !== 'electron/preload.cjs' && isBuiltin(specifier)) return
  } else if (!isBuiltin(specifier) && pkg !== 'electron' && packages.has(pkg)) {
    const outsideUI = ['lib', 'types', 'platform'].includes(layer) || file === session
    if (outsideUI && (uiPackage.test(pkg) || specifier.endsWith('.css'))) {
      failures.push(file + ' cannot import UI package ' + pkg + ' in ' + layer)
    } else if (pkg === 'reicon-react' && file !== 'src/components/ui/icons.tsx') {
      failures.push(file + ' must use the shared icon frame in components/ui/icons')
    }
    return
  }
  failures.push(`${file} cannot import ${specifier} in ${layer}`)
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
  const direct = layer === 'electron' || specifier.endsWith('.css')
  const resolved = direct
    ? resolvePath(file, specifier)
    : ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule?.resolvedFileName
  const target = resolved && relative(resolved)
  if (!target || !graph.has(target)) {
    failures.push(`${name} references ${specifier} outside the application graph`)
    return
  }
  graph.get(name).add(target)
  const other = layerOf(target)
  const restrictedStyle = target.endsWith('.css') && ['types', 'lib', 'platform', 'store'].includes(layer)
  const outsideSession = name === session && !['lib', 'types'].includes(other)
  if (restrictedStyle || outsideSession || entries.includes(target) || name === 'electron/preload.cjs' ||
      (layer !== other && !layers[layer]?.includes(other))) {
    failures.push(`${name} may not depend on ${target}`)
  }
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
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const literal = node => add(file, node && ts.isStringLiteralLike(node) ? node.text : undefined)
  visit(source)
  function visit(node) {
    if ((ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) && colorProperty.test(node.name.text)) {
      const input = node.initializer
      const value = input && ts.isJsxExpression(input) ? input.expression : input
      if (value && ts.isStringLiteralLike(value)) checkColor(file, value.text)
    } else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) literal(node.moduleSpecifier)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      literal(node.argument.literal)
    } else if (ts.isExternalModuleReference(node)) {
      literal(node.expression)
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      literal(node.arguments[0])
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Worker') {
      if (relative(file) !== 'src/platform/libraryWorkers.ts') {
        failures.push(relative(file) + ' must use the platform worker lifecycle')
      }
      const url = node.arguments?.[0]
      if (url && ts.isNewExpression(url) && ts.isIdentifier(url.expression) && url.expression.text === 'URL') {
        literal(url.arguments?.[0])
      } else {
        failures.push(`${relative(file)} has an untraceable worker`)
      }
    }
    ts.forEachChild(node, visit)
  }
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
for (const entry of entries) {
  if (graph.has(entry)) walk(entry)
  else failures.push(`Missing entry: ${entry}`)
}
const unreachable = [...graph.keys()].filter(file => !file.endsWith('.d.ts') && !visited.has(file))
for (const file of unreachable) failures.push(`Unreachable module: ${file}`)
for (const file of graph.keys()) walk(file) // Also detect cycles isolated from the entries.

if (process.argv.includes('--json')) {
  const dependencies = Object.fromEntries([...graph].map(([name, deps]) => [name, [...deps].sort()]))
  console.log(JSON.stringify({ entries, dependencies, external: [...external].sort(), failures }, null, 2))
} else {
  console.log(`${fileNames.length} renderer modules, ${styles.length} styles, ${desktop.length} desktop, ${shared.length} shared, ${unreachable.length} unreachable`)
  if (process.argv.includes('--report')) {
    for (const [file, deps] of graph) console.log(`${file}: ${[...deps].join(', ')}`)
    console.log(`External imports: ${[...external].sort().join(', ')}`)
  }
  for (const failure of failures) console.error(failure)
}
if (failures.length) process.exitCode = 1
