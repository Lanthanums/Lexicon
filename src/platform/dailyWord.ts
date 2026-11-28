import type { DictProviderConfig } from '../types'
import { lookupWord, type LookupResult } from './dictionary'

interface DailyArticle {
  word: string
  definition?: string
  partOfSpeech?: string
  example?: string | null
  source?: string
}

export interface DailyWordResult {
  wotd: DailyArticle
  data: LookupResult | null
}

type DailyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>
const CACHE_PREFIX = 'lexicon-daily-'
const DAILY_URL = 'https://wordoftheday.freeapi.me/'

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function parseArticle(value: unknown): DailyArticle | undefined {
  const row = record(value)
  if (!row || typeof row.word !== 'string' || !row.word.trim()) return undefined
  return {
    word: row.word,
    definition: typeof row.definition === 'string' ? row.definition : undefined,
    partOfSpeech: typeof row.partOfSpeech === 'string' ? row.partOfSpeech : undefined,
    example: typeof row.example === 'string' ? row.example : undefined,
    source: typeof row.source === 'string' ? row.source : undefined,
  }
}

function isLookupResult(value: unknown): value is LookupResult {
  const row = record(value)
  return !!row && typeof row.text === 'string' && typeof row.gloss === 'string' &&
    (row.phonetic === undefined || typeof row.phonetic === 'string') &&
    Array.isArray(row.meanings) && row.meanings.every(value => {
      const meaning = record(value)
      return !!meaning && typeof meaning.pos === 'string' && typeof meaning.en === 'string' &&
        (meaning.zh === undefined || typeof meaning.zh === 'string')
    })
}

function readCache(storage: () => DailyStorage, key: string): DailyWordResult | undefined {
  try {
    const raw = storage().getItem(key)
    const cached = raw ? record(JSON.parse(raw)) : undefined
    const wotd = parseArticle(cached?.wotd)
    const data = cached?.data
    if (wotd && (data == null || isLookupResult(data))) return { wotd, data: data ?? null }
  } catch { /* A missing or damaged cache is refreshed from the provider. */ }
}

async function fetchArticle(signal: AbortSignal): Promise<DailyArticle | undefined> {
  try {
    const response = await fetch(DAILY_URL, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    })
    if (response.ok) return parseArticle(await response.json())
  } catch { /* A missing remote article falls back to the user's library. */ }
}

export function createDailyWordSource(storage: () => DailyStorage, dictionary = lookupWord) {
  return async function loadDailyWord(
    day: string, providers: DictProviderConfig[], signal: AbortSignal, retryDefinition = false,
  ): Promise<DailyWordResult | undefined> {
    if (signal.aborted) return undefined
    const key = CACHE_PREFIX + day
    const cached = readCache(storage, key)
    if (cached && (cached.data || !retryDefinition)) return cached
    const wotd = cached?.wotd ?? await fetchArticle(signal)
    if (!wotd || signal.aborted) return undefined

    let data: LookupResult | null = null
    try {
      data = await dictionary(wotd.word.toLowerCase(), signal, providers)
    } catch { /* The English article remains available after a lookup failure. */ }
    if (signal.aborted) return undefined

    const result = { wotd, data }
    try {
      const cache = storage()
      const keys = Array.from({ length: cache.length }, (_, index) => cache.key(index))
      for (const old of keys) {
        if (old?.startsWith(CACHE_PREFIX) && old !== key) cache.removeItem(old)
      }
      cache.setItem(key, JSON.stringify(result))
    } catch { /* Storage is optional for an already available article. */ }
    return result
  }
}

export const loadDailyWord = createDailyWordSource(() => window.localStorage)
