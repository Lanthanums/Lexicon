import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const directory = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(import.meta.url)
const { desktopFixture, out } = require('./desktopFixture.cjs')

test('independent desktop suites own distinct profiles and reuse only their own on restart', async t => {
  const first = desktopFixture('fixture')
  const second = desktopFixture('fixture')
  assert.notEqual(first.profile, second.profile)
  assert.equal(path.dirname(first.profile), out)
  const calls: { args: string[]; env: NodeJS.ProcessEnv; executablePath?: string }[] = []
  t.mock.method(require('playwright')._electron, 'launch', async (options: typeof calls[number]) => calls.push(options))
  const exe = process.env.LEXICON_EXE
  try {
    delete process.env.LEXICON_EXE
    await first.launchDesktop()
    assert.deepEqual(calls[0].args, [path.resolve(directory, '..')])
    assert.equal(calls[0].executablePath, undefined)
    process.env.LEXICON_EXE = 'synthetic.exe'
    await first.launchDesktop()
    assert.deepEqual(calls[1].args, [])
    assert.equal(calls[1].executablePath, 'synthetic.exe')
    await second.launchDesktop()
    assert.deepEqual(calls.map(call => call.env.LEXICON_TEST_DATA), [first.profile, first.profile, second.profile])
  } finally {
    if (exe === undefined) delete process.env.LEXICON_EXE
    else process.env.LEXICON_EXE = exe
  }
})

test('integration entrypoints leave profile choice and browser launch to their fixtures', () => {
  for (const file of readdirSync(directory).filter(name => /\.e2e\.[cm]js$/.test(name) || name === 'library-performance.mjs')) {
    const source = readFileSync(path.join(directory, file), 'utf8')
    assert.doesNotMatch(source, /LEXICON_(?:TEST_DATA|EXE|TEST_BROWSER)|['"]playwright['"]/, file)
  }
})

test('only frame-sensitive desktop suites opt into uninterrupted rendering', async t => {
  const firstWindow = mock.fn()
  const evaluate = mock.fn()
  const close = mock.fn()
  t.mock.method(require('playwright')._electron, 'launch', async () => ({ firstWindow, evaluate, close }))
  await desktopFixture('ordinary').launchDesktop()
  assert.equal(evaluate.mock.callCount(), 0)
  const measured = desktopFixture('measured', { continuousFrames: true })
  await measured.launchDesktop()
  assert.equal(firstWindow.mock.callCount(), 1)
  const setBackgroundThrottling = mock.fn()
  evaluate.mock.calls[0].arguments[0]({
    BrowserWindow: { getAllWindows: () => [{ webContents: { setBackgroundThrottling } }] },
  })
  assert.deepEqual(setBackgroundThrottling.mock.calls[0].arguments, [false])
  firstWindow.mock.mockImplementationOnce(() => { throw new Error('window missing') })
  await assert.rejects(measured.launchDesktop(), /window missing/)
  assert.equal(close.mock.callCount(), 1)
})
