import type { LibraryState, Settings } from '../types'
import { defaultDictionaryProviders } from './dictionaryProviders'
import { SHAPE_THRESHOLD } from './similarity'

const DEFAULT_SETTINGS: Settings = {
  synonymMode: 'offline',
  threshold: SHAPE_THRESHOLD.initial,
  dictProviders: defaultDictionaryProviders(),
}

export const EMPTY: LibraryState = {
  customSets: {},
  synonymSets: {},
  words: {},
  groups: {},
  stats: {},
  settings: DEFAULT_SETTINGS,
  learning: { enabled: true, addCount: 0, traces: [] },
  activity: {},
}
