import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const directory = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)
const { desktopFixture } = require('./desktopFixture.cjs')
const { out, waitForSnapshot } = require('./pageFixture.cjs')

function syntheticPage() {
  return Object.assign(new EventEmitter(), { pageErrors: async (): Promise<Error[]> => [] })
}

test('snapshot polling awaits each predicate and returns the matching bytes without a second read', async () => {
  const raw = '{ "snapshotAt": 2 }'
  for (const source of ['disk', 'mirror']) {
    const versions = ['{"snapshotAt":1}', raw, '{"snapshotAt":3}']
    const page = { evaluate: async () => versions.shift() }
    const result = await waitForSnapshot(page, source, async (state: { snapshotAt: number }) => state.snapshotAt === 2)
    assert.deepEqual(result, { state: { snapshotAt: 2 }, raw })
    assert.equal(versions.length, 1)
  }
})

test('snapshot waits may skip the known damaged original but never another malformed publication', async () => {
  const versions = ['{original', '{different']
  const page = { evaluate: async () => versions.shift() }
  await assert.rejects(waitForSnapshot(page, 'mirror', () => true, { damagedOriginal: '{original' }), SyntaxError)
  assert.equal(versions.length, 0)
})

test('independent desktop suites own distinct profiles and reuse only their own on restart', async t => {
  const first = desktopFixture('fixture')
  const second = desktopFixture('fixture')
  assert.notEqual(first.profile, second.profile)
  assert.equal(path.dirname(first.profile), out)
  const calls: { args: string[]; env: NodeJS.ProcessEnv; executablePath?: string }[] = []
  t.mock.method(require('playwright')._electron, 'launch', async (options: typeof calls[number]) => {
    calls.push(options)
    return { evaluate: mock.fn(), firstWindow: async () => syntheticPage(), close: mock.fn(async () => {}) }
  })
  const offline = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']
  const exe = process.env.LEXICON_EXE
  try {
    delete process.env.LEXICON_EXE
    const initial = await first.launchDesktop()
    initial.page.emit('pageerror', new Error('first load'))
    assert.deepEqual(calls[0].args, [...offline, path.resolve(directory, '..')])
    assert.equal(calls[0].executablePath, undefined)
    await assert.rejects(first.launchDesktop(), /previous window/)
    await first.closeDesktop()
    process.env.LEXICON_EXE = 'synthetic.exe'
    const restart = await first.launchDesktop()
    restart.page.emit('pageerror', new Error('restart'))
    assert.deepEqual(calls[1].args, offline)
    assert.equal(calls[1].executablePath, 'synthetic.exe')
    await second.launchDesktop()
    assert.deepEqual(first.report.errors, ['first load', 'restart'])
    assert.deepEqual(second.report.errors, [])
    assert.deepEqual(calls.map(call => call.env.LEXICON_TEST_DATA), [first.profile, first.profile, second.profile])
  } finally {
    if (exe === undefined) delete process.env.LEXICON_EXE
    else process.env.LEXICON_EXE = exe
  }
})

test('early renderer errors and events arriving during buffer collection appear exactly once', async t => {
  const fixture = desktopFixture('early')
  const page = syntheticPage()
  page.pageErrors = async () => {
    page.emit('pageerror', new Error('repeated'))
    return [new Error('before the listener'), new Error('repeated'), new Error('repeated')]
  }
  t.mock.method(require('playwright')._electron, 'launch', async () => ({
    evaluate: mock.fn(), firstWindow: async () => page, close: mock.fn(async () => {}),
  }))
  await fixture.launchDesktop()
  page.emit('pageerror', new Error('later'))
  assert.deepEqual(fixture.report.errors, ['before the listener', 'repeated', 'repeated', 'later'])
  await fixture.closeDesktop()
})

test('integration entrypoints leave profile choice and browser launch to their fixtures', () => {
  for (const file of readdirSync(directory).filter(name => /\.e2e\.[cm]js$/.test(name) || name === 'library-performance.mjs')) {
    const source = readFileSync(path.join(directory, file), 'utf8')
    assert.doesNotMatch(source, /LEXICON_(?:TEST_DATA|EXE|TEST_BROWSER|ARTIFACT_DIR)|['"]playwright['"]/, file)
    assert.doesNotMatch(source, /setItem\(\s*['"]lexicon-guide-v3['"]/, file)
    if (file.endsWith('.mjs')) assert.doesNotMatch(source, /desktopFixture\.cjs/, file)
    else assert.doesNotMatch(source, /\.firstWindow\(|\.on\(['"]pageerror['"]|process\.exitCode|app\.close\(|report\.passed/, file)
  }
})

test('desktop tests isolate external routes and stop on a failed network setup', async t => {
  const evaluate = mock.fn()
  const close = mock.fn(async () => {})
  t.mock.method(require('playwright')._electron, 'launch', async () => ({ evaluate, close, firstWindow: async () => syntheticPage() }))
  const fixture = desktopFixture('offline')
  await fixture.launchDesktop()
  const onBeforeRequest = mock.fn()
  const handle = mock.fn()
  await evaluate.mock.calls[0].arguments[0]({
    app: { whenReady: async () => {} },
    session: { defaultSession: { protocol: { handle }, webRequest: { onBeforeRequest } } },
  })
  const [scheme, respondOffline] = handle.mock.calls[0].arguments
  assert.equal(scheme, 'https')
  assert.deepEqual(await respondOffline({ url: 'https://wordoftheday.freeapi.me/' }).json(), {})
  assert.equal(respondOffline({ url: 'https://example.invalid/test' }).type, 'error')
  const [filter, intercept] = onBeforeRequest.mock.calls[0].arguments
  assert.deepEqual(filter.urls, ['http://*/*', 'lexicon://app/fwd*', 'lexicon://app/youdao/*'])
  const respond = mock.fn()
  intercept({}, respond)
  assert.deepEqual(respond.mock.calls[0].arguments, [{ cancel: true }])
  await fixture.closeDesktop()
  evaluate.mock.mockImplementationOnce(() => { throw new Error('offline setup failed') })
  await assert.rejects(fixture.launchDesktop(), /offline setup failed/)
  assert.equal(close.mock.callCount(), 2)
})

test('only frame-sensitive desktop suites opt into uninterrupted rendering', async t => {
  const firstWindow = mock.fn(async () => syntheticPage())
  const evaluate = mock.fn()
  const close = mock.fn(async () => {})
  t.mock.method(require('playwright')._electron, 'launch', async () => ({ firstWindow, evaluate, close }))
  await desktopFixture('ordinary').launchDesktop()
  assert.equal(evaluate.mock.callCount(), 1)
  assert.equal(firstWindow.mock.callCount(), 1)
  const measured = desktopFixture('measured', { continuousFrames: true })
  await measured.launchDesktop()
  assert.equal(firstWindow.mock.callCount(), 2)
  assert.equal(evaluate.mock.callCount(), 3)
  const setBackgroundThrottling = mock.fn()
  const setPosition = mock.fn()
  const [prepare, options] = evaluate.mock.calls.at(-1)!.arguments
  assert.deepEqual(options, { continuousFrames: true, offscreen: process.platform === 'win32' })
  const window = { setPosition, getSize: () => [1320, 900], webContents: { setBackgroundThrottling } }
  const electron = {
    BrowserWindow: { getAllWindows: () => [window] },
    screen: { getAllDisplays: () => [{ bounds: { x: 0 } }, { bounds: { x: -1920 } }] },
  }
  prepare(electron, { continuousFrames: true, offscreen: false })
  assert.equal(setPosition.mock.callCount(), 0)
  prepare(electron, { continuousFrames: false, offscreen: true })
  assert.deepEqual(setBackgroundThrottling.mock.calls.map(call => call.arguments), [[false]])
  assert.ok(setPosition.mock.calls[0].arguments[0] + window.getSize()[0] < -1920)
  await measured.closeDesktop()
  firstWindow.mock.mockImplementationOnce(() => { throw new Error('window missing') })
  await assert.rejects(measured.launchDesktop(), /window missing/)
  assert.equal(close.mock.callCount(), 2)
})

test('the desktop report includes shutdown errors and preserves failures through cleanup', async t => {
  const reports: Record<string, { passed: boolean; failure?: string; errors: string[] }> = {}
  t.mock.method(require('node:fs/promises'), 'writeFile', async (file: string, json: string) => {
    reports[path.basename(file)] = JSON.parse(json)
  })
  t.mock.method(console, 'log', () => {})
  t.mock.method(console, 'error', () => {})
  const events: string[] = []
  const pages: EventEmitter[] = []
  t.mock.method(require('playwright')._electron, 'launch', async () => {
    const page = syntheticPage()
    pages.push(page)
    let initialized = false
    let destroyed = false
    return {
      firstWindow: async () => page,
      evaluate: async (evaluate: (electron: unknown) => void) => {
        if (initialized) {
          evaluate({ BrowserWindow: { getAllWindows: () => [{ destroy: () => { destroyed = true } }] } })
          events.push('destroy')
        } else {
          events.push('initialize')
          initialized = true
        }
      },
      close: async () => {
        events.push('close')
        if (pages.length === 2) page.emit('pageerror', new Error('unload failed'))
        if ((pages.length === 3 && !destroyed) || pages.length === 4) throw new Error('close failed')
      },
    }
  })
  const previous = process.exitCode
  try {
    const clean = desktopFixture('clean')
    await clean.run(clean.launchDesktop)
    assert.deepEqual(reports['clean-report.json'], { checks: [], errors: [], passed: true })
    assert.equal(process.exitCode, previous)

    const shutdown = desktopFixture('shutdown')
    await shutdown.run(shutdown.launchDesktop)
    assert.equal(process.exitCode, 1)
    assert.equal(reports['shutdown-report.json'].passed, false)
    assert.deepEqual(reports['shutdown-report.json'].errors, ['unload failed'])

    const close = desktopFixture('close')
    await close.run(close.launchDesktop)
    assert.match(reports['close-report.json'].failure!, /close failed/)

    const failure = desktopFixture('motion-guide', { reportName: 'guide' })
    await failure.run(async () => {
      await failure.launchDesktop()
      throw new Error('original failure')
    }, async () => {
      events.push('capture')
      throw new Error('capture failed')
    })
    assert.match(reports['guide-report.json'].failure!, /original failure/)
    assert.deepEqual(events, [
      'initialize', 'close', 'initialize', 'close',
      'initialize', 'close', 'destroy', 'close',
      'initialize', 'capture', 'destroy', 'close',
    ])
  } finally {
    process.exitCode = previous
  }
})

test('CI runs every source scenario once, checks the packaged release and preserves the v2 entrypoints', () => {
  const { scripts } = require('../package.json') as { scripts: Record<string, string> }
  const workflow = readFileSync(path.join(directory, '../.github/workflows/verify.yml'), 'utf8')
  const { jobs } = require('js-yaml').load(workflow) as {
    jobs: Record<string, { steps: { run?: string; env?: Record<string, string> }[] }>
  }
  const exercised: string[] = []
  const packaged: string[] = []
  for (const job of Object.values(jobs)) {
    for (const { run, env } of job.steps) {
      for (const [, command] of (run ?? '').matchAll(/npm run (test:[\w:-]+)/g)) {
        assert.ok(scripts[command], command)
        for (const [, name] of scripts[command].matchAll(/\bnode tests\/([\w.-]+\.e2e\.[cm]js)\b/g)) {
          if (env?.LEXICON_EXE) {
            assert.ok(run?.includes('--check-package'))
            packaged.push(name)
          } else exercised.push(name)
        }
      }
    }
  }

  const files = readdirSync(directory).filter(name => /\.e2e\.[cm]js$/.test(name))
  const aliases = ['desktop', 'unified', 'synonyms'].map(name => name + '.e2e.cjs')
  for (const name of aliases) {
    const source = readFileSync(path.join(directory, name), 'utf8').replace(/^\s*\/\/.*$/gm, '').trim()
    assert.match(source, /^require\((['"])\.\/v2\.e2e\.cjs\1\);?$/, name)
  }
  assert.deepEqual(packaged, ['release.e2e.cjs'])
  assert.deepEqual(exercised.sort(), files.filter(name => !aliases.includes(name)).sort())
})
