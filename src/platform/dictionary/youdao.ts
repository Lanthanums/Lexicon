import type { LookupResult, WordMeaning } from '@/types'
import { normalizeEntryText } from '../../lib/entryText'
import { fetchLexical } from '../lexicalTransport'

interface YoudaoTranslation {
  pos?: string
  tran?: string
  tr?: { l?: { i?: string | string[] } }[]
}

interface YoudaoEntry {
  'return-phrase'?: string | { l?: { i?: string } }
  ukphone?: string
  usphone?: string
  trs?: YoudaoTranslation[]
  wfs?: { wf?: { value?: string } }[]
}

interface YoudaoResponse {
  input?: string
  meta?: { input?: string }
  ec?: { word?: YoudaoEntry | YoudaoEntry[] }
  simple?: { word?: YoudaoEntry | YoudaoEntry[] }
  web_trans?: { 'web-translation'?: unknown[] }
}

export class UnverifiedYoudaoEntry extends Error {}

function normalizeHeadword(value?: string): string {
  return typeof value === 'string' ? normalizeEntryText(value) : ''
}

function matchesYoudaoEntry(entry: YoudaoEntry, text: string): boolean {
  const phrase = entry['return-phrase']
  const headword = typeof phrase === 'string' ? phrase : phrase?.l?.i
  return normalizeHeadword(headword) === text ||
    (entry.wfs ?? []).some(form => normalizeHeadword(form.wf?.value) === text)
}

function youdaoMeanings(translation: YoudaoTranslation): WordMeaning[] {
  if (translation.tran?.trim()) {
    return [{ pos: translation.pos?.trim() ?? '', en: '', zh: translation.tran.trim() }]
  }
  return (translation.tr ?? []).flatMap(part => part.l?.i ?? []).map(value => {
    const gloss = value.trim()
    const pos = gloss.match(/^([a-z]+(?:[./][a-z]+)*\.)\s*/i)?.[0] ?? ''
    return { pos: pos.trim(), en: '', zh: gloss.slice(pos.length) }
  })
}

function verifiedEntry(data: YoudaoResponse, word: string): YoudaoEntry | undefined {
  const requested = normalizeHeadword(word)
  const echoes = [data.input, data.meta?.input].map(normalizeHeadword).filter(Boolean)
  // HTTP 200 can contain a complete dictionary entry for an unrelated query.
  if (echoes.some(echo => echo !== requested)) throw new UnverifiedYoudaoEntry()

  const entries = [data.ec?.word ?? []].flat()
  const simple = [data.simple?.word ?? []].flat()
  const simpleMatches = simple.some(entry => matchesYoudaoEntry(entry, requested))
  const entry = entries.find(candidate =>
    matchesYoudaoEntry(candidate, requested) ||
    (!candidate['return-phrase'] && (simpleMatches || (!simple.length && echoes.length > 0))))
  if (!entry && (entries.length || (simple.length && !simpleMatches))) throw new UnverifiedYoudaoEntry()
  return entry
}

export async function youdaoLookup(
  word: string,
  signal?: AbortSignal,
): Promise<LookupResult | null> {
  const res = await fetchLexical(
    `/youdao/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(word)}`,
    { route: 'direct', signal },
  )
  if (!res.ok) throw new Error(`Youdao request failed (${res.status})`)
  const data = (await res.json()) as YoudaoResponse
  const entry = verifiedEntry(data, word)
  const meanings = (entry?.trs ?? []).flatMap(youdaoMeanings)
    .filter(meaning => meaning.zh && !/人名|译作|姓氏|地名/.test(meaning.zh))
    .slice(0, 4)
  if (!meanings.length) {
    // Web translations alone lack a verified dictionary entry.
    if (data.web_trans?.['web-translation']?.length) throw new UnverifiedYoudaoEntry()
    return null
  }
  const phone = entry?.ukphone?.trim() || entry?.usphone?.trim()
  return {
    text: word,
    phonetic: phone ? `/${phone}/` : undefined,
    gloss: meanings.slice(0, 2).map(meaning => meaning.zh).join('；'),
    meanings,
  }
}
