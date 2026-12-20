import type { LibrarySnapshot, WordSnapshot } from '../types'

const MAX_ENTRY_LENGTH = 256

export function normalizeEntryText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ')
}

export function parseEntries(value: string) {
  const seen = new Set<string>()
  const words: string[] = [], invalid: string[] = [], repeated: string[] = []
  for (const raw of value.split(/[;；\r\n]+/)) {
    const text = normalizeEntryText(raw)
    if (!text) continue
    if (text.length > MAX_ENTRY_LENGTH || !/^[a-z]+(?:[' -][a-z]+)*$/.test(text)) {
      invalid.push(text)
    } else if (seen.has(text)) {
      repeated.push(text)
    } else {
      seen.add(text)
      words.push(text)
    }
  }
  return { words, invalid, repeated }
}

/** For one lookup, stop at the first spelling the batch index would retain. */
export function findEntryWord(words: readonly WordSnapshot[], text: string) {
  const key = normalizeEntryText(text)
  return words.find(word => normalizeEntryText(word.text) === key)
}

export function indexEntryWords(state: Pick<LibrarySnapshot, 'words'>): Map<string, WordSnapshot> {
  const index = new Map<string, WordSnapshot>()
  for (const word of Object.values(state.words)) {
    const text = normalizeEntryText(word.text)
    if (!index.has(text)) index.set(text, word)
  }
  return index
}
