import type { LookupResult, WordSnapshot } from '../types'

function hasUnverifiedGloss(result: Pick<WordSnapshot, 'phonetic' | 'gloss' | 'meanings'>): boolean {
  if (result.phonetic?.trim() || result.meanings.some(meaning => meaning.en.trim())) return false
  // Legacy web_trans imports could contain several untyped Chinese snippets.
  return /^\p{Script=Han}+$/u.test(result.gloss.trim()) ||
    result.meanings.every(meaning => !meaning.pos.trim())
}

/** A replacement needs Chinese text as well as supporting dictionary evidence. */
export function isUsableBackup(result: LookupResult): boolean {
  return /\p{Script=Han}/u.test(result.gloss) && !hasUnverifiedGloss(result)
}

export function needsDefinitionRetry(word: WordSnapshot): boolean {
  return word.source === 'api' && hasUnverifiedGloss(word)
}
