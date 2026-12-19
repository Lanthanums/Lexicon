import type { LibraryState } from '../types'
import { defaultDictionaryProviders } from './dictionaryProviders'
import { SHAPE_THRESHOLD } from './similarity'

export const DEFAULT_SYNONYM_MODE = 'offline'
export const SYNONYM_KEY_LIMIT = 256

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
