import type { LookupResult, WordMeaning } from '@/types'
import { fetchLexical } from '../lexicalTransport'

const PART_ABBREVIATIONS: Record<string, string> = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
  pronoun: 'pron.',
  preposition: 'prep.',
  conjunction: 'conj.',
  interjection: 'int.',
  exclamation: 'int.',
  determiner: 'det.',
  article: 'art.',
  numeral: 'num.',
  auxiliary: 'aux.',
}

const MEANING_LIMIT = 4

interface DefinitionGroup {
  partOfSpeech: string
  definitions: { definition: string }[]
}

const stripHtml = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

// Both sources inspect only the first two definitions in each part of speech, before skipping blanks.
function englishMeanings(part: string, definitions: DefinitionGroup['definitions'], remaining = MEANING_LIMIT) {
  const key = part.trim().toLowerCase()
  const pos = Object.hasOwn(PART_ABBREVIATIONS, key) ? PART_ABBREVIATIONS[key] : part
  const meanings: WordMeaning[] = []
  for (const sense of definitions.slice(0, 2)) {
    if (meanings.length === remaining) break
    const en = stripHtml(sense.definition)
    if (en) meanings.push({ pos, en })
  }
  return meanings
}

/**
 * Fallback chain. Every sub-source is optional and fails soft:
 *
 *  - Wiktionary and Dictionary API can both supply English definitions.
 *  - MyMemory supplies the Chinese gloss, including when Wiktionary is unreachable.
 *  - A Wiktionary miss is conclusive only when Dictionary API has no entry either.
 */
export function createWiktionaryChain() {
  // A hard failure skips both Wiktionary routes for this dictionary's lifetime.
  let available = true
  const markUnavailable = () => { available = false }

  return async function lookup(text: string, signal?: AbortSignal): Promise<LookupResult | null> {
    const [wiktMeanings, dictionaryEntry, wiktPhonetic, gloss] = await Promise.all([
      available ? wiktionaryMeanings(text, markUnavailable, signal) : undefined,
      dictionaryApiLookup(text, signal),
      available ? wiktionaryIpa(text, signal) : undefined,
      translateZh(text, signal),
    ])
    signal?.throwIfAborted()
    if (wiktMeanings === null && !dictionaryEntry) return null
    const meanings = wiktMeanings?.length ? wiktMeanings : dictionaryEntry?.meanings ?? []
    const phonetic = dictionaryEntry?.phonetic ?? wiktPhonetic
    if (meanings.length > 0) {
      // Give each part of speech a translation slot before translating additional senses.
      const representatives = meanings.filter((meaning, index) =>
        meanings.findIndex(candidate => candidate.pos === meaning.pos) === index)
      const selected = [...new Set([...representatives, ...meanings])].slice(0, 3)
      await Promise.all(selected.map(async meaning => {
        const translation = await translateZh(meaning.en, signal)
        if (translation) meaning.zh = translation
      }))
      signal?.throwIfAborted()
      const translatedSenses = [...new Set(selected.flatMap(meaning => meaning.zh ? [meaning.zh] : []))]
      return {
        text,
        phonetic,
        gloss: gloss || translatedSenses.slice(0, 2).join('；') || meanings[0].en,
        meanings,
      }
    }
    // wiktionary unreachable → MyMemory alone still yields the Chinese gloss
    if (gloss) return { text, phonetic, gloss, meanings: [] }
    return null
  }
}

/* ---------- source 1: Wiktionary REST definitions ---------- */

/**
 * null  = definitive miss (HTTP 404 — host reachable, no such word)
 * undefined = unavailable for this lookup. Only a failed request disables later requests.
 */
async function wiktionaryMeanings(
  word: string,
  markUnavailable: () => void,
  signal?: AbortSignal,
): Promise<WordMeaning[] | null | undefined> {
  let res: Response
  try {
    res = await fetchLexical(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
      { route: 'direct', timeout: 4_000, signal },
    )
  } catch {
    signal?.throwIfAborted()
    markUnavailable()
    return undefined
  }
  // A response can win the fetch race after its caller has already cancelled.
  signal?.throwIfAborted()
  if (res.status === 404) return null
  if (!res.ok) {
    markUnavailable()
    return undefined
  }
  // A malformed or slow body affects only this lookup. Other sources may already have valid results.
  try {
    const data = (await res.json()) as Record<string, Partial<DefinitionGroup>[]>
    const meanings: WordMeaning[] = []
    for (const entry of data.en ?? []) {
      const remaining = MEANING_LIMIT - meanings.length
      if (!remaining) break
      meanings.push(...englishMeanings(entry.partOfSpeech ?? '', entry.definitions ?? [], remaining))
    }
    return meanings
  } catch {
    signal?.throwIfAborted()
    return undefined
  }
}

/* ---------- source 2: dictionaryapi.dev definitions and phonetic ---------- */

interface DictApiEntry {
  phonetic?: string
  phonetics?: Array<{ text?: string }>
  meanings?: DefinitionGroup[]
}

async function dictionaryApiLookup(
  word: string,
  signal?: AbortSignal,
): Promise<Pick<LookupResult, 'phonetic' | 'meanings'> | undefined> {
  try {
    const res = await fetchLexical(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
      { route: 'forward', timeout: 12_000, signal },
    )
    if (!res.ok) return undefined
    const entries = (await res.json()) as DictApiEntry[]
    const phonetic = entries.flatMap(entry => [
      entry.phonetic,
      ...(entry.phonetics ?? []).map(item => item.text),
    ]).find(value => value?.trim())?.trim()
    // A malformed entry invalidates this response, including its phonetic, even beyond the display limit.
    const meanings = entries.flatMap(entry => (entry.meanings ?? []).flatMap(({ partOfSpeech, definitions }) => {
      if (!Array.isArray(definitions)) throw new TypeError('Invalid dictionary definitions')
      return definitions.length ? englishMeanings(partOfSpeech, definitions) : []
    })).slice(0, MEANING_LIMIT)
    return phonetic || meanings.length ? { phonetic, meanings } : undefined
  } catch {
    return undefined
  }
}

/* ---------- source 3: IPA from Wiktionary wikitext ---------- */

async function wiktionaryIpa(
  word: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  try {
    const url =
      `https://en.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(word)}` +
      `&prop=wikitext&format=json&formatversion=2&origin=*`
    const res = await fetchLexical(url, { route: 'direct', timeout: 4_000, signal })
    if (!res.ok) return undefined
    const data = (await res.json()) as { parse?: { wikitext?: string } }
    const wt = data.parse?.wikitext
    if (!wt) return undefined
    // {{IPA|en|/ˈflaʊ.ə(ɹ)/|/ˈflaʊ.ɚ/}} — take the first IPA transcription
    const m = wt.match(/\{\{\s*IPA\s*\|\s*en\s*\|([^}]+)\}\}/i)
    if (!m) return undefined
    const cand = m[1]
      .split('|')
      .map((s) => s.trim())
      .find((s) => /^[/[]/.test(s) && !s.includes('='))
    return cand
  } catch {
    return undefined
  }
}

/* ---------- source 4: MyMemory Chinese gloss ---------- */

async function translateZh(text: string, signal?: AbortSignal): Promise<string> {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text,
    )}&langpair=en|zh-CN`
    const res = await fetchLexical(url, { route: 'forward', timeout: 12_000, signal })
    if (!res.ok) return ''
    const data = (await res.json()) as {
      responseData?: { translatedText?: string }
    }
    const t = data.responseData?.translatedText?.trim() ?? ''
    // MyMemory signals quota/limit problems inside the text itself, and on
    // a miss it sometimes echoes the source word back — both mean "no gloss"
    if (!/\p{Script=Han}/u.test(t) || /QUERY LENGTH LIMIT|MYMEMORY WARNING|INVALID/i.test(t)) return ''
    if (t.toLowerCase() === text.trim().toLowerCase()) return ''
    return t
  } catch {
    return ''
  }
}
