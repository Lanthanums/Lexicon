import type { DictProviderConfig, LookupResult, WordMeaning } from '@/types'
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

/* ---------- provider: baidu translate ---------- */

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
  const res = await fetchLexical(url, { route: 'forward', signal })
  if (!res.ok) return null
  const data = (await res.json()) as {
    trans_result?: Array<{ src: string; dst: string }>
    error_code?: string
  }
  const dst = data.trans_result?.[0]?.dst?.trim()
  if (!dst) return null
  return {
    text: word,
    gloss: dst,
    meanings: [{ pos: '', en: '', zh: dst }],
  }
}

/* ---------- provider: youdao zhiyun (registered) ---------- */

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
  const res = await fetchLexical(url, { route: 'forward', signal })
  if (!res.ok) return null
  const data = (await res.json()) as {
    errorCode?: string
    translation?: string[]
    basic?: { phonetic?: string; explains?: string[] }
  }
  if (data.errorCode !== '0' || !data.translation?.[0]) return null
  const gloss = data.translation[0].trim()
  const meanings: WordMeaning[] = (data.basic?.explains ?? [])
    .slice(0, 4)
    .map((e) => {
      const m = /^([a-z]+\.|abbr\.)\s*(.+)$/i.exec(e.trim())
      return m
        ? { pos: m[1], en: '', zh: m[2].trim() }
        : { pos: '', en: '', zh: e.trim() }
    })
  if (meanings.length === 0) meanings.push({ pos: '', en: '', zh: gloss })
  return {
    text: word,
    phonetic: data.basic?.phonetic ? `/${data.basic.phonetic}/` : undefined,
    gloss,
    meanings,
  }
}
