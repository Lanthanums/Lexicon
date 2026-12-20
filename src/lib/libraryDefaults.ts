import type { LibrarySnapshot, LibraryState, Settings } from '../types'
import { defaultDictionaryProviders } from './dictionaryProviders'
import { SHAPE_THRESHOLD } from './similarity'

// Structured cloning drops all readonly descriptors. Only this boundary widens the result to a draft.
export function copyLibrary(state: LibrarySnapshot): LibraryState {
  return structuredClone(state) as LibraryState
}

export const DEFAULT_SYNONYM_MODE = 'offline'
export const SYNONYM_KEY_LIMIT = 256

export function isSynonymKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= SYNONYM_KEY_LIMIT
}

// Anonymous verification is allowed. Only an absent result means offline.
export function verificationKey(settings: Pick<Settings, 'synonymMode' | 'synonymApiKey'>) {
  return settings.synonymMode === 'verified' ? settings.synonymApiKey?.trim() ?? '' : undefined
}

/** Each profile, guide and reset gets private tables and provider records. */
export function emptyLibrary(): LibraryState {
  return {
    customSets: {},
    synonymSets: {},
    words: {},
    groups: {},
    stats: {},
    settings: {
      synonymMode: DEFAULT_SYNONYM_MODE,
      threshold: SHAPE_THRESHOLD.initial,
      dictProviders: defaultDictionaryProviders(),
    },
    learning: { enabled: true, addCount: 0, traces: [] },
    activity: {},
  }
}
