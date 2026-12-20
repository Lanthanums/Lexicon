import type { EntryEvidence } from '../lib/entryPlan'
import { verificationKey } from '../lib/libraryDefaults'
import { normalizeLemma, sensesFor, type SynonymSense, type SynonymShard } from '../lib/wordnet'
import { isRecord } from '../types'
import { fetchLexical } from './lexicalTransport'

// A letter is absent, loading or ready. Dropping a failed request makes a later lookup retryable.
const shards = new Map<string, Promise<SynonymShard> | SynonymShard>()

/** Drag suggestions use only already-loaded direct synsets. */
export function hasCachedSynonymEvidence(words: string[]): boolean {
  if (words.length > 8) return false
  const terms = words.map(normalizeLemma)
  return terms.some(term => {
    const shard = shards.get(term[0])
    if (!shard || shard instanceof Promise) return false
    return sensesFor(term, shard).some(sense =>
      !sense.related && terms.every(member => sense.terms.includes(member)))
  })
}

async function loadShard(first: string): Promise<SynonymShard> {
  const response = await fetchLexical(`/wordnet/${first}.json`, { route: 'direct' })
  const data: unknown = response.ok ? await response.json() : undefined
  if (!isRecord(data) || !isRecord(data.lookup) || !isRecord(data.senses)) {
    throw new Error('离线词库未能加载，请检查安装文件是否完整。')
  }
  // The offline build checks every member and sense against the pinned manifest.
  return { lookup: data.lookup, senses: data.senses } as SynonymShard
}

export async function lookupSynonyms(word: string): Promise<SynonymSense[]> {
  const first = normalizeLemma(word)[0]
  if (!/^[a-z]$/.test(first ?? '')) return []
  let shard = shards.get(first)
  if (!shard) {
    shard = loadShard(first).then(data => {
      shards.set(first, data)
      return data
    }, error => {
      shards.delete(first)
      throw error
    })
    shards.set(first, shard)
  }
  // Results have their own array but share the page's sense records. Protect only the records we expose.
  const senses = sensesFor(word, await shard)
  for (const sense of senses) {
    Object.freeze(sense.terms)
    Object.freeze(sense)
  }
  return senses
}

/** The API corroborates a lemma relation, not the selected sense or interchangeability. */
export async function verifySynonyms(word: string, key: string, signal: AbortSignal, request?: typeof fetch): Promise<Set<string>> {
  const params = new URLSearchParams({ rel_syn: normalizeLemma(word), max: '1000' })
  if (key.trim()) params.set('key', key.trim())
  const url = 'https://api.datamuse.com/words?' + params.toString()
  const response = await fetchLexical(url, { route: 'forward', signal, request })
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'API 拒绝访问，请检查密钥或稍后重试。' : '联网校验暂时不可用，请稍后重试或切换离线候选。')
  const data: unknown = await response.json()
  if (!Array.isArray(data) || !data.every(row => row && typeof row === 'object' && typeof row.word === 'string')) throw new Error('API 返回了无法识别的结果，本次未完成校验。')
  return new Set(data.map(row => normalizeLemma(row.word)))
}

function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

// Both a successful result and a service outage belong to the key that produced them.
function createVerifier(key: string, batch: AbortSignal, request?: typeof fetch) {
  const results = new Map<string, ReturnType<EntryEvidence['verify']>>()
  let failure: Error | undefined

  async function requestTerms(lemma: string) {
    if (failure) throw failure
    try {
      const terms = await verifySynonyms(lemma, key, batch, request)
      // Freezing a Set leaves its entries mutable. Keep it private to this response.
      return Object.freeze({ has: (term: string) => terms.has(term) })
    } catch (error) {
      if (batch.aborted) throw error
      failure ??= error instanceof Error && !/^(AbortError|TimeoutError)$/.test(error.name)
        ? error : new Error('联网校验超时，本批其余单词已跳过校验。')
      throw failure
    }
  }

  return {
    key,
    terms(lemma: string) {
      let pending = results.get(lemma)
      if (!pending) {
        pending = requestTerms(lemma)
        results.set(lemma, pending)
      }
      return pending
    },
  }
}

/** Prefetch and planning share a verifier only while the same configuration is active. */
export function createEntryEvidence(
  settings: () => Parameters<typeof verificationKey>[0],
  batch: AbortSignal,
  request?: typeof fetch,
): EntryEvidence {
  let verifier: ReturnType<typeof createVerifier> | undefined
  function currentVerifier() {
    const key = verificationKey(settings())
    if (key === undefined) {
      verifier = undefined
      throw new DOMException('近义词联网校验已关闭', 'AbortError')
    }
    if (verifier?.key !== key) verifier = createVerifier(key, batch, request)
    return verifier
  }

  return {
    async lookup(word) {
      // The shard is shared by the whole page. Only cancel this batch's wait.
      batch.throwIfAborted()
      return waitFor(lookupSynonyms(word), batch)
    },
    async verify(word, signal) {
      // An individual planning attempt may stop waiting. Only the batch owns the transport.
      const active = signal ? AbortSignal.any([batch, signal]) : batch
      active.throwIfAborted()
      const source = currentVerifier()
      const terms = await waitFor(source.terms(normalizeLemma(word)), active)
      active.throwIfAborted()
      if (source !== currentVerifier()) throw new DOMException('近义词校验设置已更改', 'AbortError')
      return terms
    },
  }
}
