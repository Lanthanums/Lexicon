interface LexicalRequest {
  route: 'direct' | 'forward'
  signal?: AbortSignal
  timeout?: number
  request?: typeof fetch
}

/** Keep caller cancellation and the provider deadline active while the response body is read. */
export async function fetchLexical(
  url: string,
  { route, signal, timeout = 8_000, request = fetch }: LexicalRequest,
): Promise<Response> {
  signal?.throwIfAborted()
  const deadline = AbortSignal.timeout(timeout)
  return request(route === 'forward' ? '/fwd?url=' + encodeURIComponent(url) : url, {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  })
}
