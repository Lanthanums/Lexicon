import type { Word } from '../types'

function dayHash(day: string) {
  let hash = 0
  for (const character of day) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return Math.abs(hash)
}

export function selectDailyWord(
  words: Record<string, Word>,
  day: string,
  previous?: string,
  random = Math.random,
): Word | undefined {
  const ordered = Object.values(words).sort((a, b) => a.text.localeCompare(b.text))
  if (!ordered.length) return undefined
  if (previous === undefined) return ordered[dayHash(day) % ordered.length]
  const alternatives = ordered.filter(word => word.text !== previous)
  return alternatives[Math.floor(random() * alternatives.length)] ?? ordered[0]
}
