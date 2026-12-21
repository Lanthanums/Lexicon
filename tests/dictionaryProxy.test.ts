import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { dictionaryResponse } = createRequire(import.meta.url)('../shared/dictionaryProxy.cjs')
function proxy(target: string, version: string): Promise<Response> {
  const url = new URL('/fwd', 'lexicon://app')
  url.searchParams.set('url', target)
  return dictionaryResponse(url, version)
}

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

test('desktop dictionary keeps a bounded binary body and cancels on the first oversized chunk', async t => {
  const limit = 8 * 1024 * 1024
  let cancelled = 0
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname === '/empty') return new Response(null)
    const chunks = [new Uint8Array([255]), new Uint8Array(limit - 2), new Uint8Array([128])]
    if (url.pathname === '/oversized') chunks.push(new Uint8Array([1]))
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift()
        if (chunk) controller.enqueue(chunk)
        else controller.close()
      },
      cancel() { cancelled++ },
    }, { highWaterMark: 0 })
    return new Response(body, { status: 429 })
  })
  const empty = await proxy('https://192.0.2.1/empty', 'test')
  assert.equal(empty.headers.get('content-type'), 'application/json')
  assert.equal(await empty.text(), '')
  const exact = await proxy('https://192.0.2.1/exact', 'test')
  assert.equal(exact.status, 429)
  const bytes = new Uint8Array(await exact.arrayBuffer())
  assert.equal(bytes.length, limit)
  assert.equal(bytes[0], 255)
  assert.equal(bytes.at(-1), 128)
  assert.equal(cancelled, 0)
  await assert.rejects(proxy('https://192.0.2.1/oversized', 'test'), /too large/)
  assert.equal(cancelled, 1)
})

test('desktop dictionary cancels each discarded redirect body under one deadline', async t => {
  const signals: AbortSignal[] = []
  let cancelled = 0
  t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
    assert.ok(init.signal)
    signals.push(init.signal)
    const body = new ReadableStream({ cancel() { cancelled++ } })
    return new Response(body, { status: 302, headers: { location: '/next' } })
  })
  await assert.rejects(proxy('https://192.0.2.1/start', 'test'), /Too many redirects/)
  assert.equal(cancelled, 5)
  assert.equal(new Set(signals).size, 1)
})

test('development uses the desktop forwarding policy and keeps upstream errors private', async t => {
  const { createServer } = await import('vite')
  const server = await createServer({
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 25183, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    assert.ok(address && typeof address === 'object' && address.address === '127.0.0.1')
    const local = globalThis.fetch
    const request = (target: string) => local('http://127.0.0.1:' + address.port + '/fwd?url=' + encodeURIComponent(target), {
      headers: { connection: 'close' },
    })
    const upstream = t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
      const url = new URL(input)
      if (url.pathname === '/failure') throw new Error('synthetic-private-details')
      if (url.pathname === '/redirect') return Response.redirect('http://example.invalid')
      return new Response(init.redirect, { status: 429, headers: { 'content-type': 'application/json' } })
    })
    const response = await request('https://192.0.2.1/result')
    assert.equal(response.status, 429)
    assert.equal(await response.text(), 'manual')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    for (const path of ['/failure', '/redirect']) {
      const failure = await request('https://192.0.2.1' + path)
      assert.equal(failure.status, 502)
      assert.equal(await failure.text(), 'Unable to load resource')
    }
    assert.equal(upstream.mock.callCount(), 3)
  } finally {
    await server.close()
  }
})

test('only dictionary routes are forwarded and untrusted destinations fail before a request', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('unreachable'))
  assert.equal(dictionaryResponse(new URL('lexicon://app/index.html'), 'test'), undefined)
  assert.equal(dictionaryResponse(new URL('lexicon://app/fwd-other'), 'test'), undefined)
  for (const target of ['http://example.invalid/', 'https://localhost/', 'https://192.0.2.1:444/']) {
    await assert.rejects(proxy(target, 'test'))
  }
  assert.equal(upstream.mock.callCount(), 0)
})
