/** fetch with a hard timeout so a slow network fails fast into fallbacks */
export async function fetchWithTimeout(
  url: string,
  ms: number,
  signal?: AbortSignal,
): Promise<Response> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  const onAbort = () => ctrl.abort()
  signal?.addEventListener('abort', onAbort)
  if (signal?.aborted) ctrl.abort()
  try {
    return await fetch(url, { signal: ctrl.signal })
  } finally {
    clearTimeout(t)
    signal?.removeEventListener('abort', onAbort)
  }
}

export function forwardedLookupUrl(url: string) {
  return '/fwd?url=' + encodeURIComponent(url)
}

export async function fwdFetch(
  url: string,
  ms: number,
  signal?: AbortSignal,
): Promise<Response> {
  return fetchWithTimeout(forwardedLookupUrl(url), ms, signal)
}
