import type { DictionaryChange } from '@/lib/dictionaryProviders'
import type { ClusterPreview, DraftEdit, ManagedKind } from '@/lib/libraryEdits'
import { createContext, useContext } from 'react'
import type { LibraryState, Settings } from '@/types'

export type LibraryImport = { operation: 'import'; text: string } | { operation: 'restore' }
export type LibraryImportResult = 'imported' | 'invalid' | 'too-large' | 'busy' | 'stale' | 'recovery-failed'

export interface LibraryApi {
  state: LibraryState
  getCurrentState: () => LibraryState
  /** Commit synchronous work on a private draft and provide conflict-aware undo. */
  managementTransaction: <T>(update: DraftEdit<T>) => { value: T; undo: () => void }
  deleteManaged: (kind: ManagedKind, id: string) => () => void
  setThreshold: (t: number) => void
  updateSynonymSettings: (patch: Pick<Settings, 'synonymMode' | 'synonymApiKey'>) => void
  changeDictionary: (change: DictionaryChange) => void
  /** Returns an undo callback; throws when the library changed during the preview. */
  recluster: (preview: ClusterPreview) => () => void
  setLearningEnabled: (on: boolean) => void
  applyTrace: (id: string) => void
  ackTrace: (id: string) => void
  removeTrace: (id: string) => void
  clearTraces: () => void
  recordAnswer: (id: string, correct: boolean) => void
  replaceLibrary: (source: LibraryImport) => Promise<LibraryImportResult>
  clearAll: () => void
}

export const LibraryContext = createContext<LibraryApi | null>(null)

export function useLibrary(): LibraryApi {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary must be used inside LibraryProvider')
  return ctx
}
