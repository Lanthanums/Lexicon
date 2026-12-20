import { normalizeEntryText } from '../lib/entryText'
import { fetchLexical } from './lexicalTransport'
import { hasDefinition, isRecord, type LookupResult } from '../types'
import type { Dictionary } from './dictionary'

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

function parseArticle(row: unknown): DailyArticle | undefined {
  if (!isRecord(row) || typeof row.word !== 'string' || !row.word.trim()) return undefined
  return {
    word: row.word,
    definition: typeof row.definition === 'string' ? row.definition : undefined,
    partOfSpeech: typeof row.partOfSpeech === 'string' ? row.partOfSpeech : undefined,
    example: typeof row.example === 'string' ? row.example : undefined,
    source: typeof row.source === 'string' ? row.source : undefined,
  }
}

function isLookupResult(value: unknown): value is LookupResult {
  return isRecord(value) && hasDefinition(value) &&
    (value.phonetic === undefined || typeof value.phonetic === 'string')
}

// The Add action uses data.text. Keep the article available for retry when
// a valid-looking definition belongs to a different word.
function articleResult(wotd: DailyArticle, data: LookupResult | null): DailyWordResult {
  const matches = data && normalizeEntryText(data.text) === normalizeEntryText(wotd.word)
  return { wotd, data: matches ? data : null }
}

function readCache(storage: () => DailyStorage, key: string): DailyWordResult | undefined {
  try {
    const raw = storage().getItem(key)
    const cached: unknown = raw ? JSON.parse(raw) : undefined
    if (!isRecord(cached)) return
    const wotd = parseArticle(cached.wotd)
    const data = cached.data
    if (wotd && (data == null || isLookupResult(data))) return articleResult(wotd, data ?? null)
  } catch { /* A missing or damaged cache is refreshed from the provider. */ }
}

async function fetchArticle(signal: AbortSignal): Promise<DailyArticle | undefined> {
  try {
    const response = await fetchLexical(DAILY_URL, { route: 'direct', signal })
    if (response.ok) return parseArticle(await response.json())
  } catch { /* A missing remote article falls back to the user's library. */ }
}

export function createDailyWordSource(lookupWord: Dictionary['lookupWord'], storage: () => DailyStorage = () => window.localStorage) {
  return async function loadDailyWord(
    day: string, signal: AbortSignal, retryDefinition = false,
  ): Promise<DailyWordResult | undefined> {
    if (signal.aborted) return undefined
    const key = CACHE_PREFIX + day
    const cached = readCache(storage, key)
    if (cached && (cached.data || !retryDefinition)) return cached
    const wotd = cached?.wotd ?? await fetchArticle(signal)
    if (!wotd || signal.aborted) return undefined

    let data: LookupResult | null = null
    try {
      data = await lookupWord(wotd.word.toLowerCase(), signal)
    } catch { /* The English article remains available after a lookup failure. */ }
    if (signal.aborted) return undefined

    const result = articleResult(wotd, data)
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
