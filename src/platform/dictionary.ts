import type { DictProviderConfig, LookupResult } from '@/types'
import { isUsableBackup } from '../lib/definitionQuality'
import { CREDENTIAL_DICTIONARIES, WIKTIONARY, YOUDAO_WEB } from '../lib/dictionaryProviders'
import { customLookup } from './dictionary/custom'
import { baiduLookup, youdaoCloudLookup } from './dictionary/translation'
import { createWiktionaryChain } from './dictionary/wiktionary'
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

function addBuiltInBackup(providers: DictProviderConfig[]) {
  if (!providers.some(provider => provider.id === WIKTIONARY.configured.id)) {
    providers.push(WIKTIONARY_FALLBACK)
  }
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CACHE_LIMIT = 500

/** Requests and cached entries share exactly one provider configuration and lifetime. */
export function createDictionary(lifetime: AbortSignal, providers: readonly DictProviderConfig[] = DEFAULT_CHAIN) {
  const cache = new Map<string, { at: number; result: LookupResult }>()
  // A caller can supply editable settings. Pin the enabled rows for the lifetime of this cache.
  const configured = providers.filter(p => p.enabled).map(p => ({ ...p }))
  const backups = configured.filter(provider =>
    provider.id !== YOUDAO_WEB.configured.id && provider.id !== CREDENTIAL_DICTIONARIES.youdaoCloud.id)
  addBuiltInBackup(backups)

  const wiktionaryChain = createWiktionaryChain()

  function runProvider(
    p: DictProviderConfig,
    word: string,
    signal: AbortSignal,
  ): Promise<LookupResult | null> {
    switch (p.id) {
      case YOUDAO_WEB.configured.id:
        return youdaoLookup(word, signal)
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
    text: string,
    signal: AbortSignal,
    mode: 'lookup' | 'retry',
    onYoudaoFallback?: () => void,
  ): Promise<LookupResult> {
    const chain = (mode === 'retry' ? backups : configured).slice()
    let sawMiss = false
    let sawError = false
    let needsVerifiedBackup = mode === 'retry'
    for (const p of chain) {
      if (needsVerifiedBackup && onYoudaoFallback && p.id !== YOUDAO_WEB.configured.id) {
        onYoudaoFallback()
        onYoudaoFallback = undefined
      }
      // one retry for the fast primary provider — transient hiccups are common
      const attempts = p.id === YOUDAO_WEB.configured.id ? 2 : 1
      for (let i = 0; i < attempts; i++) {
        signal.throwIfAborted()
        try {
          const result = await runProvider(p, text, signal)
          signal.throwIfAborted()
          if (result && (!needsVerifiedBackup || isUsableBackup(result))) return result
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
    // Any definitive miss takes precedence over network errors.
    if (sawError && !sawMiss) throw new WordLookupNetworkError(text)
    throw new WordNotFoundError(text)
  }

  function beginLookup(raw: string, signal?: AbortSignal) {
    const active = signal ? AbortSignal.any([signal, lifetime]) : lifetime
    active.throwIfAborted()
    const key = raw.trim().toLowerCase()
    if (!key) throw new WordNotFoundError(raw)
    return { key, active }
  }

  async function lookupWord(raw: string, signal?: AbortSignal, onYoudaoFallback?: () => void): Promise<LookupResult> {
    const { key, active } = beginLookup(raw, signal)
    const cached = cache.get(key)
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return structuredClone(cached.result)
    if (cached) cache.delete(key)
    const result = await lookupWithProviders(key, active, 'lookup', onYoudaoFallback)
    active.throwIfAborted()
    if (!cache.has(key) && cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
    cache.set(key, { at: Date.now(), result })
    return structuredClone(result)
  }

  // Manual retries must bypass both the cached result and the unverified primary source.
  async function retryDefinition(raw: string, signal?: AbortSignal) {
    const { key, active } = beginLookup(raw, signal)
    return lookupWithProviders(key, active, 'retry')
  }

  return { lookupWord, retryDefinition }
}

export type Dictionary = ReturnType<typeof createDictionary>
