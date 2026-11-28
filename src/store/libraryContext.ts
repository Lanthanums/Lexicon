import { createContext, useContext } from 'react'
import type { DictProviderConfig, LibraryState, Settings } from '@/types'

export type LibraryImportResult = 'imported' | 'invalid' | 'too-large' | 'busy' | 'stale' | 'recovery-failed'

export interface LibraryApi {
  state: LibraryState
  getCurrentState: () => LibraryState
  /** Commit synchronous work on a private draft and provide conflict-aware undo. */
  managementTransaction: <T>(update: (draft: LibraryState) => T & (T extends PromiseLike<unknown> ? never : unknown)) => { value: T; undo: () => void }
  deleteManaged: (kind: 'word' | 'shape' | 'synonym' | 'custom', id: string) => () => void
  setThreshold: (t: number) => void
  updateSynonymSettings: (patch: Pick<Settings, 'synonymMode' | 'synonymApiKey'>) => void
  updateDictProvider: (id: string, patch: Partial<DictProviderConfig>) => void
  addDictProvider: (cfg: DictProviderConfig) => void
  removeDictProvider: (id: string) => void
  /** move a provider to the front of the chain, making it the primary */
  setPrimaryProvider: (id: string) => void
  /** Returns an undo callback; throws when the library changed during the preview. */
  recluster: (baseline: LibraryState, clusters: string[][]) => () => void
  setLearningEnabled: (on: boolean) => void
  applyTrace: (id: string) => void
  ackTrace: (id: string) => void
  removeTrace: (id: string) => void
  clearTraces: () => void
  recordAnswer: (id: string, correct: boolean) => void
  importState: (json: string) => Promise<LibraryImportResult>
  clearAll: () => void
}

export const LibraryContext = createContext<LibraryApi | null>(null)

export function useLibrary(): LibraryApi {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary must be used inside LibraryProvider')
  return ctx
}
