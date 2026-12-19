const { lookup } = require('node:dns/promises')
const { isIP } = require('node:net')

function isPrivate(ip) {
  const normalized = ip.toLowerCase()
  if (normalized.includes(':')) {
    if (normalized.startsWith('::ffff:')) return isPrivate(normalized.slice(7))
    return normalized === '::' || normalized === '::1' || /^(fc|fd|fe[89ab])/.test(normalized)
  }
  const [a, b] = ip.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
}
function untilAborted(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('Dictionary request timed out'))
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
async function publicTarget(raw, signal) {
  const target = new URL(raw)
  if (target.protocol !== 'https:' || target.username || target.password || (target.port && target.port !== '443')) throw new Error('Only public HTTPS dictionary URLs are allowed')
  const host = target.hostname.replace(/^\[|\]$/g, '')
  if (/^(localhost|.*\.(localhost|local|internal))$/i.test(host)) throw new Error('Local target blocked')
  // DNS can stall far longer than the request budget on unstable networks.
  const addresses = isIP(host) ? [{ address: host }] : await untilAborted(lookup(host, { all: true }), signal)
  if (!addresses.length || addresses.some(a => isPrivate(a.address))) throw new Error('Private target blocked')
  return target
}
async function proxy(raw, version) {
  let target = raw
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    for (let i = 0; i < 5; i++) {
      const url = await publicTarget(target, controller.signal)
      const upstream = await fetch(url, { redirect: 'manual', signal: controller.signal, headers: { 'user-agent': `Mozilla/5.0 Lexicon/${version}` } })
      if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location')) {
        target = new URL(upstream.headers.get('location'), url).href
        await upstream.body?.cancel()
        continue
      }
      const reader = upstream.body?.getReader(), chunks = []
      let total = 0
      if (reader) while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 8 * 1024 * 1024) { await reader.cancel(); throw new Error('Dictionary response too large') }
        chunks.push(Buffer.from(value))
      }
      return new Response(Buffer.concat(chunks), { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } })
    }
    throw new Error('Too many redirects')
  } finally { clearTimeout(timer) }
}

module.exports = { proxy }
