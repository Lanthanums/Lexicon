import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { Root as DialogRoot } from '@radix-ui/react-dialog'
import { Root as AlertDialogRoot } from '@radix-ui/react-alert-dialog'
import { Root as PopoverRoot } from '@radix-ui/react-popover'
import { Root as DropdownMenuRoot } from '@radix-ui/react-dropdown-menu'
import { Root as SelectRoot } from '@radix-ui/react-select'
import { Dialog } from '../src/components/ui/dialog'
import { AlertDialog } from '../src/components/ui/alert-dialog'
import { Popover } from '../src/components/ui/popover'
import { DropdownMenu } from '../src/components/ui/dropdown-menu'
import { Select } from '../src/components/ui/select'

test('Radix roots without a DOM element remain direct exports of the shared controls', () => {
  assert.equal(Dialog, DialogRoot)
  assert.equal(AlertDialog, AlertDialogRoot)
  assert.equal(Popover, PopoverRoot)
  assert.equal(DropdownMenu, DropdownMenuRoot)
  assert.equal(Select, SelectRoot)
})

test('renderer exports have a caller or a named contract test', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const config = path.join(root, 'tsconfig.tests.json')
  const { fileNames, options, errors } = ts.parseJsonConfigFileContent(
    ts.readConfigFile(config, ts.sys.readFile).config, ts.sys, root, undefined, config,
  )
  assert.deepEqual(errors, [])
  // Only the project's module symbols matter here. Skip external declarations.
  const program = ts.createProgram(fileNames, { ...options, noResolve: true, noLib: true, types: [] })
  const checker = program.getTypeChecker()
  const unused = new Map<ts.Symbol, { file: string; names: Set<string> }>()
  const sources = program.getSourceFiles()
  for (const file of sources) {
    const module = checker.getSymbolAtLocation(file)
    if (!file.isDeclarationFile && module && path.relative(root, file.fileName).startsWith('src' + path.sep)) {
      unused.set(module, {
        file: path.relative(root, file.fileName),
        names: new Set(checker.getExportsOfModule(module).map(symbol => symbol.name)),
      })
    }
  }
  assert.ok(unused.size > 0)

  function names(specifier: ts.Node) {
    const module = checker.getSymbolAtLocation(specifier)
    return module && unused.get(module)?.names
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && node.importClause) {
      const remaining = names(node.moduleSpecifier)
      const { name, namedBindings } = node.importClause
      if (name) remaining?.delete('default')
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const item of namedBindings.elements) remaining?.delete((item.propertyName ?? item.name).text)
      } else if (namedBindings && names(node.getSourceFile())) {
        // Test introspection of an entire namespace does not certify each individual export.
        remaining?.clear()
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const remaining = names(node.moduleSpecifier)
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const item of node.exportClause.elements) remaining?.delete((item.propertyName ?? item.name).text)
      } else remaining?.clear()
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      names(node.argument.literal)?.delete(node.qualifier?.getText() ?? 'default')
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      // Lazy components and the shell access default exports. Named members
      // loaded only at runtime should also have an explicit contract test.
      names(node.arguments[0])?.delete('default')
    }
    ts.forEachChild(node, visit)
  }
  for (const file of sources) visit(file)
  const messages = [...unused.values()].flatMap(({ file, names }) =>
    [...names].map(name => `${file} exports ${name}`))
  assert.deepEqual(messages, [])
})
