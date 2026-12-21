import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

function source(file: string) {
  return ts.createSourceFile(file, readFileSync(new URL('../' + file, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
}

function calls(node: ts.Node, object: string, method: string): ts.CallExpression[] {
  const matches: ts.CallExpression[] = []
  function visit(child: ts.Node) {
    if (ts.isCallExpression(child) && ts.isPropertyAccessExpression(child.expression) &&
        ts.isIdentifier(child.expression.expression) &&
        child.expression.expression.text === object && child.expression.name.text === method) {
      matches.push(child)
    }
    ts.forEachChild(child, visit)
  }
  visit(node)
  return matches
}

function literal(node: ts.Node | undefined) {
  assert.ok(node && ts.isStringLiteral(node), 'Expected a static string in the desktop contract')
  return node.text
}

test('the Windows host and installer use the same application identity and icon', () => {
  const { build, main } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const host = source(main)
  const registrations = calls(host, 'app', 'setAppUserModelId')
  assert.equal(registrations.length, 1)
  assert.equal(literal(registrations[0].arguments[0]), build.win.appId ?? build.appId)
  const icons = calls(host, 'path', 'join').filter(call => {
    const tail = call.arguments.at(-1)
    return tail && ts.isStringLiteral(tail) && tail.text.endsWith('.ico')
  })
  assert.deepEqual(icons.map(call => call.arguments.slice(1).map(literal).join('/')), [build.win.icon])
  assert.equal(build.nsis.installerIcon, build.win.icon)
  assert.equal(build.nsis.uninstallerIcon, build.win.icon)
  assert.equal(build.nsis.shortcutName, build.productName)
})

const releaseMethods = {
  saveBeforeImport: ['snapshot:before-import', 1],
  saveSnapshot: ['snapshot:save', 1],
  hasBeforeImport: ['snapshot:has-before-import', 0],
  loadBeforeImport: ['snapshot:load-before-import', 0],
  loadSnapshot: ['snapshot:load', 0],
  setTheme: ['appearance:set', 1],
  openDataFolder: ['data:open', 0],
} as const

function assertGuardedHandler(handler: ts.Node, label: string) {
  assert.ok(ts.isArrowFunction(handler) && ts.isBlock(handler.body), label)
  const first = handler.body.statements[0]
  assert.ok(first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression), label)
  assert.equal(first.expression.expression.getText(), 'trusted', label)
  assert.equal(first.expression.arguments[0]?.getText(), handler.parameters[0]?.name.getText(), label)
  return handler
}

test('the renderer has no ambient desktop capability', () => {
  const ambient: 'lexicon' extends keyof Window ? true : false = false
  assert.equal(ambient, false)
})

test('the sandboxed bridge exposes the declared methods through registered, guarded channels', () => {
  const preload = source('electron/preload.cjs')
  const declarations = source('src/platform/desktop.ts')
  const window = declarations.statements.filter(ts.isInterfaceDeclaration).find(node => node.name.text === 'DesktopWindow')
  const bridge = window?.members.find(member => member.name?.getText() === 'lexicon')
  assert.ok(bridge && ts.isPropertySignature(bridge) && bridge.type && ts.isTypeLiteralNode(bridge.type))
  const signature = new Map(bridge.type.members.map(member => {
    assert.ok(ts.isMethodSignature(member) && ts.isIdentifier(member.name))
    return [member.name.text, member.parameters.length]
  }))

  const exposures = calls(preload, 'contextBridge', 'exposeInMainWorld')
  assert.equal(exposures.length, 1)
  assert.equal(literal(exposures[0].arguments[0]), 'lexicon')
  const methods = exposures[0].arguments[1]
  assert.ok(methods && ts.isObjectLiteralExpression(methods))
  const exposed = new Map(methods.properties.map(method => {
    assert.ok(ts.isPropertyAssignment(method) && ts.isIdentifier(method.name))
    const arity = signature.get(method.name.text)
    assert.notEqual(arity, undefined, method.name.text)
    const invocation = calls(method.initializer, 'ipcRenderer', 'invoke')
    assert.equal(invocation.length, 1, method.name.text)
    assert.equal(invocation[0].arguments.length - 1, arity, method.name.text)
    return [method.name.text, { channel: literal(invocation[0].arguments[0]), arity }]
  }))
  assert.deepEqual(exposed.get('finishBeforeImport'), { channel: 'snapshot:finish-before-import', arity: 1 })
  assert.deepEqual(exposed.get('resumeBeforeImport'), { channel: 'snapshot:resume-before-import', arity: 1 })
  assert.deepEqual(exposed.get('preserveSnapshots'), { channel: 'snapshot:preserve', arity: 1 })
  assert.equal(exposed.size, signature.size)
  assert.equal(methods.properties.length, signature.size)
  for (const [method, [channel, arity]] of Object.entries(releaseMethods)) {
    assert.deepEqual(exposed.get(method), { channel, arity }, 'v3.0.6 bridge method: ' + method)
  }
  const channels = new Map([...exposed.values()].map(({ channel, arity }) => [channel, arity]))
  assert.equal(channels.size, exposed.size)

  const handlers = calls(source('electron/main.cjs'), 'ipcMain', 'handle')
  assert.deepEqual(handlers.map(handler => literal(handler.arguments[0])).sort(), [...channels.keys()].sort())
  for (const registration of handlers) {
    const channel = literal(registration.arguments[0])
    const handler = assertGuardedHandler(registration.arguments[1], channel)
    assert.equal(handler.parameters.length - 1, channels.get(channel), channel)
  }
})

test('the bridge contract rejects handlers that perform work before validating their caller', () => {
  const source = ts.createSourceFile('probe.cjs', 'event => { record(); trusted(event) }', ts.ScriptTarget.Latest, true)
  const statement = source.statements[0]
  assert.ok(ts.isExpressionStatement(statement))
  assert.throws(() => assertGuardedHandler(statement.expression, 'untrusted order'))
})
