import type { LibraryState, Settings } from '../types'
import { defaultDictionaryProviders } from './dictionaryProviders'

export const SHAPE_THRESHOLD = { min: .5, max: .95, step: .01, initial: .7 } as const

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
