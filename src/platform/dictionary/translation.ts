import { isRecord, type DictProviderConfig, type LookupResult, type WordMeaning } from '@/types'
import { plainDefinition } from '../../lib/definitionQuality'
import { md5 } from 'js-md5'
import { fetchLexical } from '../lexicalTransport'

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  )
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// Both signed services treat HTTP errors as misses. Unreadable JSON and a null
// body keep the request failure path in the provider chain.
async function translationResponse(url: string, signal?: AbortSignal) {
  const response = await fetchLexical(url, { route: 'forward', signal })
  if (!response.ok) return
  const fields: unknown = await response.json()
  if (fields == null) throw new TypeError('Empty translation response')
  return isRecord(fields) ? fields : undefined
}

function translationText(value: unknown) {
  if (typeof value !== 'string') throw new TypeError('Invalid translation text')
  return value
}

export async function baiduLookup(
  word: string,
  cfg: DictProviderConfig,
  signal?: AbortSignal,
): Promise<LookupResult | null> {
  if (!cfg.appId || !cfg.apiKey) return null
  const salt = String(Date.now())
  const sign = md5(cfg.appId + word + salt + cfg.apiKey)
  const url =
    `https://fanyi-api.baidu.com/api/trans/vip/translate?q=${encodeURIComponent(word)}` +
    `&from=en&to=zh&appid=${cfg.appId}&salt=${salt}&sign=${sign}`
  const data = await translationResponse(url, signal)
  const first: unknown = Array.isArray(data?.trans_result) ? data.trans_result[0] : undefined
  if (!isRecord(first) || first.dst == null) return null
  return plainDefinition(word, translationText(first.dst))
}

function cloudMeanings(explains: unknown): WordMeaning[] {
  if (explains == null) return []
  if (!Array.isArray(explains)) throw new TypeError('Invalid translation meanings')
  return explains.slice(0, 4).map(value => {
    const text = translationText(value).trim()
    const match = /^([a-z]+\.)\s*(.+)$/i.exec(text)
    return match
      ? { pos: match[1], en: '', zh: match[2].trim() }
      : { pos: '', en: '', zh: text }
  })
}

export async function youdaoCloudLookup(
  word: string,
  cfg: DictProviderConfig,
  signal?: AbortSignal,
): Promise<LookupResult | null> {
  if (!cfg.appId || !cfg.apiKey) return null
  const salt = crypto.randomUUID?.() ?? String(Date.now())
  const curtime = String(Math.floor(Date.now() / 1000))
  const input =
    word.length <= 20
      ? word
      : word.slice(0, 10) + String(word.length) + word.slice(-10)
  const sign = await sha256Hex(cfg.appId + input + salt + curtime + cfg.apiKey)
  const url =
    `https://openapi.youdao.com/api?q=${encodeURIComponent(word)}&from=en&to=zh-CHS` +
    `&appKey=${encodeURIComponent(cfg.appId)}&salt=${salt}&sign=${sign}&signType=v3&curtime=${curtime}`
  const data = await translationResponse(url, signal)
  const first: unknown = Array.isArray(data?.translation) ? data.translation[0] : undefined
  if (data?.errorCode !== '0' || !first) return null
  const basic = isRecord(data.basic) ? data.basic : undefined
  const meanings = cloudMeanings(basic?.explains)
  const phone = basic?.phonetic
  const definition = plainDefinition(word, translationText(first))
  if (!definition) return null
  return {
    text: word,
    phonetic: typeof phone === 'string' && phone ? `/${phone}/` : undefined,
    gloss: definition.gloss,
    meanings: meanings.length ? meanings : definition.meanings,
  }
}
