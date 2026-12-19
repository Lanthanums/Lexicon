import type { DictProviderConfig, LibraryState, LookupResult, Word } from '../types'
import { createEntryPrefetch, type EntryEvidence } from './entryPlan'
import { indexEntryWords, parseEntries } from './entryText'
import { dayKey } from './localCalendar'

export const ENTRY_BATCH_LIMIT = 100
const LOOKUP_CONCURRENCY = 4

export type EntryInput = Omit<Word, 'id' | 'groupId' | 'addedAt'>
interface EntryItem { id: string; text: string; input?: EntryInput }
export interface EntryBatch {
  items: EntryItem[]
  invalid: string[]
  repeated: number
  startedAt: number
  date: string
  remaining: string[]
}

interface LookupOptions {
  signal: AbortSignal
  evidence: EntryEvidence
  lookup: (text: string, signal: AbortSignal, providers: DictProviderConfig[], onFallback: () => void) => Promise<LookupResult>
  report: (current: number, total: number, text: string, fallback: boolean) => void
}

/** Reject invalid submissions before starting any work. Results retain paste order, even across slow fallbacks. */
export function createEntryLookup(source: string | EntryInput, state: LibraryState) {
  const parsed = parseEntries(typeof source === 'string' ? source : source.text)
  const single = parsed.words.length === 1 && !parsed.invalid.length && !parsed.repeated.length
  if (typeof source !== 'string' && !single) return { kind: 'invalid' } as const
  if (!parsed.words.length) return { kind: 'empty' } as const
  const words = indexEntryWords(state)
  const existing = words.get(parsed.words[0])
  if (single && existing) return { kind: 'existing', word: existing } as const

  async function run({ signal, evidence, lookup, report }: LookupOptions): Promise<EntryBatch> {
    signal.throwIfAborted()
    const startedAt = Date.now()
    const texts = parsed.words.slice(0, ENTRY_BATCH_LIMIT)
    const items: EntryItem[] = texts.map(text => ({ id: crypto.randomUUID(), text }))
    const batch = {
      items, invalid: parsed.invalid, repeated: parsed.repeated.length, startedAt, date: dayKey(new Date(startedAt)),
      remaining: parsed.words.slice(ENTRY_BATCH_LIMIT),
    }
    if (typeof source !== 'string') {
      items[0].input = { ...source, text: items[0].text }
      return batch
    }
    const pending = items.filter(item => !words.has(item.text))
    if (!pending.length) return batch
    const prefetch = createEntryPrefetch(state, evidence, texts, signal)
    let next = 0, finished = 0, fallback = false, latest = ''
    const progress = () => {
      if (!signal.aborted) report(Math.min(finished + 1, pending.length), pending.length, latest, fallback)
    }
    const onFallback = () => { fallback = true; progress() }
    async function worker() {
      while (next < pending.length) {
        signal.throwIfAborted()
        const item = pending[next++]
        latest = item.text
        progress()
        try {
          const result = await lookup(item.text, signal, state.settings.dictProviders, onFallback)
          const gloss = result.gloss.trim()
          if (gloss && gloss.toLowerCase() !== item.text) item.input = { ...result, text: item.text, source: 'api' }
        } catch { /* Unresolved definitions are offered for manual entry. */ }
        signal.throwIfAborted()
        finished++
        progress()
        void prefetch(item.text)
      }
    }
    await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, pending.length) }, worker))
    return batch
  }

  return { kind: 'ready', run } as const
}
