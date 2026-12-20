import type { LookupResult, WordSnapshot } from '../types'

export interface DailyArticle {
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

function dayHash(day: string) {
  let hash = 0
  for (const character of day) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return Math.abs(hash)
}

export function selectDailyWord(
  words: Record<string, WordSnapshot>,
  day: string,
  previous?: string,
  random = Math.random,
): WordSnapshot | undefined {
  const ordered = Object.values(words).sort((a, b) => a.text.localeCompare(b.text))
  if (!ordered.length) return undefined
  if (previous === undefined) return ordered[dayHash(day) % ordered.length]
  const alternatives = ordered.filter(word => word.text !== previous)
  return alternatives[Math.floor(random() * alternatives.length)] ?? ordered[0]
}

export function dailyDefinitions(
  local: Pick<WordSnapshot, 'gloss' | 'meanings'> | undefined,
  article: DailyWordResult | undefined,
) {
  const wotd = article?.wotd
  const lead = local?.gloss || wotd?.definition || ''
  const comparisonKey = (text: string) => text.replace(/[\s，,；;。]/g, '')
  const primary = comparisonKey(lead)
  let pos = wotd?.partOfSpeech || undefined
  const other: { text: string; pos: string }[] = []
  for (const sense of local?.meanings ?? article?.data?.meanings ?? []) {
    const text = local ? sense.zh || sense.en : sense.en
    if (!text.trim()) continue
    if (comparisonKey(text) === primary) pos ??= sense.pos
    else other.push({ pos: sense.pos, text })
  }
  return { lead, pos, other }
}
