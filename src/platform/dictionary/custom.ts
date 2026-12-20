import type { DictProviderConfig, LookupResult } from '@/types'
import { plainDefinition } from '../../lib/definitionQuality'
import { fetchLexical } from '../lexicalTransport'

function getPath(obj: unknown, path: string): unknown {
  let cur = obj
  for (const key of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

function customGloss(data: unknown, path?: string) {
  if (path) {
    const selected = getPath(data, path)
    if (typeof selected === 'string' && selected.trim()) return selected
  }
  for (const field of ['translation', 'dst', 'data.translation', 'result', 'text']) {
    const value = getPath(data, field)
    if (typeof value === 'string' && value.trim()) return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  }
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
  const gloss = ct.includes('json') ? customGloss(await res.json(), cfg.glossPath) : await res.text()
  return plainDefinition(word, gloss)
}
