import type { LookupResult, WordMeaning } from '@/types'
import { fetchLexical } from '../lexicalTransport'

const POS_ZH: Record<string, string> = {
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

function posAbbrev(pos: string): string {
  return POS_ZH[pos.trim().toLowerCase()] ?? pos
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

/** Skip the Wiktionary host after a hard network failure in this session. */
let wiktionaryDown = false

/**
 * Fallback chain. Every sub-source is optional and fails soft:
 *
 *  - Wiktionary and Dictionary API can both supply English definitions.
 *  - MyMemory supplies the Chinese gloss, including when Wiktionary is unreachable.
 *  - A Wiktionary miss is conclusive only when Dictionary API has no entry either.
 */
export async function wiktionaryChain(
  text: string,
  signal?: AbortSignal,
): Promise<LookupResult | null> {
  const [wiktMeanings, dictionaryEntry, wiktPhonetic, gloss] = await Promise.all([
    wiktionaryMeanings(text, signal),
    dictionaryApiLookup(text, signal),
    wiktionaryIpa(text, signal),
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

/* ---------- source 1: Wiktionary REST definitions ---------- */

interface WiktDef {
  definition: string
  examples?: string[]
}
interface WiktEntry {
  partOfSpeech: string
  language: string
  definitions?: WiktDef[]
}

/**
 * null  = definitive miss (HTTP 404 — host reachable, no such word)
 * undefined = host unreachable (trips the session circuit breaker)
 */
async function wiktionaryMeanings(
  word: string,
  signal?: AbortSignal,
): Promise<WordMeaning[] | null | undefined> {
  if (wiktionaryDown) return undefined
  let res: Response
  try {
    res = await fetchLexical(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`,
      { route: 'direct', timeout: 4_000, signal },
    )
  } catch (e) {
    if (signal?.aborted) throw e // caller cancelled — don't trip the breaker
    wiktionaryDown = true
    return undefined
  }
  if (res.status === 404) return null
  if (!res.ok) {
    wiktionaryDown = true
    return undefined
  }
  // A malformed or slow body affects only this lookup. Other sources may already have valid results.
  try {
    const data = (await res.json()) as Record<string, WiktEntry[]>
    const entries = data.en ?? []
    const meanings: WordMeaning[] = []
    for (const e of entries) {
      const pos = posAbbrev(e.partOfSpeech ?? '')
      for (const d of (e.definitions ?? []).slice(0, 2)) {
        if (meanings.length >= 4) break
        const en = stripHtml(d.definition)
        if (en) meanings.push({ pos, en })
      }
      if (meanings.length >= 4) break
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
  meanings?: Array<{
    partOfSpeech: string
    definitions: Array<{ definition: string }>
  }>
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
    const meanings = entries.flatMap(entry => (entry.meanings ?? []).flatMap(meaning =>
      meaning.definitions.slice(0, 2).map(({ definition }) => ({
        pos: posAbbrev(meaning.partOfSpeech),
        en: stripHtml(definition),
      })),
    )).filter(meaning => meaning.en).slice(0, 4)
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
  if (wiktionaryDown) return undefined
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
