import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { proxy } = createRequire(import.meta.url)('../electron/dictionaryProxy.cjs')

test('desktop dictionary forwards with the app version and checks every redirect', async t => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    calls.push(url.pathname)
    assert.equal(init.redirect, 'manual')
    assert.equal(new Headers(init.headers).get('user-agent'), 'Mozilla/5.0 Lexicon/test')
    if (url.pathname === '/start') return Response.redirect(new URL('/end', url))
    if (url.pathname === '/blocked') return Response.redirect('http://example.invalid/')
    return new Response('result', { status: 200, headers: { 'content-type': 'text/plain' } })
  })
  // A documentation address avoids DNS. All transport is intercepted.
  const response = await proxy('https://192.0.2.1/start', 'test')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('content-type'), 'text/plain')
  assert.equal(await response.text(), 'result')
  await assert.rejects(proxy('https://192.0.2.1/blocked', 'test'), /HTTPS/)
  assert.deepEqual(calls, ['/start', '/end', '/blocked'])
})
