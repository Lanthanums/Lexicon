import type { DictProviderConfig, LookupResult, WordSnapshot } from '@/types'
import { CREDENTIAL_DICTIONARIES, WIKTIONARY, YOUDAO_WEB } from '../lib/dictionaryProviders'
import { customLookup } from './dictionary/custom'
import { baiduLookup, youdaoCloudLookup } from './dictionary/translation'
import { wiktionaryChain } from './dictionary/wiktionary'
import { UnverifiedYoudaoEntry, youdaoLookup } from './dictionary/youdao'

// Resolve the configured provider chain and translate provider outcomes for callers.
export class WordNotFoundError extends Error {
  constructor(word: string) {
    super(`No dictionary entry for "${word}"`)
    this.name = 'WordNotFoundError'
  }
}

/** every enabled provider failed on the network level — worth retrying */
export class WordLookupNetworkError extends Error {
  constructor(word: string) {
    super(`All dictionary providers failed for "${word}"`)
    this.name = 'WordLookupNetworkError'
  }
}

// An omitted chain retains the implicit fallback. An explicit empty chain disables all providers.
const WIKTIONARY_FALLBACK = { ...WIKTIONARY.configured, enabled: true }
const DEFAULT_CHAIN = [YOUDAO_WEB.configured, WIKTIONARY_FALLBACK]

async function runProvider(
  p: DictProviderConfig,
  word: string,
  signal?: AbortSignal,
): Promise<LookupResult | null> {
  switch (p.id) {
    case YOUDAO_WEB.configured.id: {
      return youdaoLookup(word, signal)
    }
    case CREDENTIAL_DICTIONARIES.baidu.id:
      return baiduLookup(word, p, signal)
    case CREDENTIAL_DICTIONARIES.youdaoCloud.id:
      return youdaoCloudLookup(word, p, signal)
    case WIKTIONARY.configured.id:
      return wiktionaryChain(word, signal)
    default:
      // custom providers get their own id
      return customLookup(word, p, signal)
  }
}

async function lookupWithProviders(
  raw: string,
  signal: AbortSignal,
  providers: readonly DictProviderConfig[],
  accept: (result: LookupResult) => boolean = () => true,
  onYoudaoFallback?: () => void,
): Promise<LookupResult> {
  signal.throwIfAborted()
  const text = raw.trim().toLowerCase()
  if (!text) throw new WordNotFoundError(raw)
  const chain = providers.filter(p => p.enabled)
  let sawMiss = false
  let sawError = false
  let needsVerifiedBackup = false
  let notifiedFallback = false
  for (const p of chain) {
    if (needsVerifiedBackup && !notifiedFallback && p.id !== YOUDAO_WEB.configured.id) {
      notifiedFallback = true
      onYoudaoFallback?.()
    }
    // one retry for the fast primary provider — transient hiccups are common
    const attempts = p.id === YOUDAO_WEB.configured.id ? 2 : 1
    for (let i = 0; i < attempts; i++) {
      signal.throwIfAborted()
      try {
        const r = await runProvider(p, text, signal)
        signal.throwIfAborted()
        if (r && accept(r) && (!needsVerifiedBackup || isUsableBackup(r))) return r
        sawMiss = true // provider answered, but has no entry
        break
      } catch (e) {
        signal.throwIfAborted()
        if (e instanceof UnverifiedYoudaoEntry) {
          sawMiss = true
          needsVerifiedBackup = true
          addBuiltInBackup(chain)
          break
        }
        sawError = true // network-level failure — try again / next provider
      }
    }
  }
  // every provider errored and none gave a definitive "no entry":
  // this is a network problem, not a missing word
  if (sawError && !sawMiss) throw new WordLookupNetworkError(text)
  throw new WordNotFoundError(text)
}

function hasUnverifiedGloss(result: Pick<WordSnapshot, 'phonetic' | 'gloss' | 'meanings'>): boolean {
  if (result.phonetic?.trim() || result.meanings.some(meaning => meaning.en.trim())) return false
  // Legacy web_trans imports could contain several untyped Chinese snippets.
  return /^\p{Script=Han}+$/u.test(result.gloss.trim()) ||
    result.meanings.every(meaning => !meaning.pos.trim())
}

function isUsableBackup(result: LookupResult): boolean {
  return /\p{Script=Han}/u.test(result.gloss) && !hasUnverifiedGloss(result)
}

function addBuiltInBackup(providers: DictProviderConfig[]) {
  if (!providers.some(provider => provider.id === WIKTIONARY.configured.id)) {
    providers.push(WIKTIONARY_FALLBACK)
  }
}

export function needsDefinitionRetry(word: WordSnapshot): boolean {
  return word.source === 'api' && hasUnverifiedGloss(word)
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CACHE_LIMIT = 500

/** Requests and cached entries share exactly one provider configuration and lifetime. */
export function createDictionary(lifetime: AbortSignal, providers: readonly DictProviderConfig[] = DEFAULT_CHAIN) {
  const cache = new Map<string, { at: number; result: LookupResult }>()
  const backups = providers.filter(provider =>
    provider.enabled && provider.id !== YOUDAO_WEB.configured.id && provider.id !== CREDENTIAL_DICTIONARIES.youdaoCloud.id)
  addBuiltInBackup(backups)

  function activeSignal(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, lifetime]) : lifetime
  }

  async function lookupWord(raw: string, signal?: AbortSignal, onYoudaoFallback?: () => void): Promise<LookupResult> {
    const active = activeSignal(signal)
    active.throwIfAborted()
    const key = raw.trim().toLowerCase()
    const cached = cache.get(key)
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return structuredClone(cached.result)
    if (cached) cache.delete(key)
    const result = await lookupWithProviders(raw, active, providers, undefined, onYoudaoFallback)
    active.throwIfAborted()
    if (!cache.has(key) && cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
    cache.set(key, { at: Date.now(), result })
    return structuredClone(result)
  }

  // Manual retries must bypass both the cached result and the unverified primary source.
  function retryDefinition(word: string, signal?: AbortSignal) {
    return lookupWithProviders(word, activeSignal(signal), backups, isUsableBackup)
  }

  return { lookupWord, retryDefinition }
}

export type Dictionary = ReturnType<typeof createDictionary>
