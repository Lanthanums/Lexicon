import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchLexical } from '../src/platform/lexicalTransport'

test('requests preserve routing and remain cancellable after headers arrive', async t => {
  const deadline = new AbortController()
  const timer = t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  const caller = new AbortController()
  const seen: { url: string; signal: AbortSignal }[] = []
  const request: typeof fetch = async (url, options) => {
    assert.ok(options?.signal)
    seen.push({ url: String(url), signal: options.signal })
    return new Response('payload')
  }
  const url = 'https://example.invalid/word?a=x&b=±'
  await fetchLexical(url, { route: 'direct', request, signal: caller.signal })
  await fetchLexical(url, { route: 'forward', request, timeout: 12_000 })
  assert.deepEqual(timer.mock.calls.map(call => call.arguments), [[8000], [12000]])
  assert.deepEqual(seen.map(call => call.url), [url, '/fwd?url=' + encodeURIComponent(url)])
  assert.ok(!seen[0].signal.aborted)
  caller.abort()
  assert.equal(seen[0].signal.reason, caller.signal.reason)
  assert.equal(seen[1].signal.aborted, false)
  deadline.abort(new DOMException('timeout', 'TimeoutError'))
  assert.equal(seen[1].signal.reason, deadline.signal.reason)
  await assert.rejects(fetchLexical(url, { route: 'forward', request, signal: caller.signal }), { name: 'AbortError' })
  assert.equal(seen.length, 2)
})
