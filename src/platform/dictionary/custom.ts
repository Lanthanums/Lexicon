import type { DictProviderConfig, LookupResult } from '@/types'
import { fetchLexical } from '../lexicalTransport'

function getPath(obj: unknown, path: string): unknown {
  let cur = obj
  for (const key of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

export async function customLookup(
  word: string,
  cfg: DictProviderConfig,
  signal?: AbortSignal,
): Promise<LookupResult | null> {
  if (!cfg.endpoint) return null
  const url = cfg.endpoint
    .replace('{word}', encodeURIComponent(word))
    .replace('{appid}', encodeURIComponent(cfg.appId ?? ''))
    .replace('{key}', encodeURIComponent(cfg.apiKey ?? ''))
  const res = await fetchLexical(url, { route: 'forward', signal })
  if (!res.ok) return null
  const ct = res.headers.get('content-type') ?? ''
  let gloss = ''
  if (ct.includes('json')) {
    const data = (await res.json()) as unknown
    if (cfg.glossPath) {
      const v = getPath(data, cfg.glossPath)
      if (typeof v === 'string') gloss = v.trim()
    }
    if (!gloss) {
      // try a few common shapes before giving up
      for (const p of [
        'translation',
        'dst',
        'data.translation',
        'result',
        'text',
      ]) {
        const v = getPath(data, p)
        if (typeof v === 'string' && v.trim()) {
          gloss = v.trim()
          break
        }
        if (Array.isArray(v) && typeof v[0] === 'string') {
          gloss = v[0].trim()
          break
        }
      }
    }
  } else {
    gloss = (await res.text()).trim()
  }
  if (!gloss) return null
  return {
    text: word,
    gloss,
    meanings: [{ pos: '', en: '', zh: gloss }],
  }
}
