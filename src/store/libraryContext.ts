import { createContext, useContext } from 'react'
import type { Dictionary } from '@/platform/dictionary'
import type { LibraryApi } from './librarySession'

type LibraryContextValue = LibraryApi & Dictionary

export const LibraryContext = createContext<LibraryContextValue | null>(null)

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary must be used inside LibraryProvider')
  return ctx
}
