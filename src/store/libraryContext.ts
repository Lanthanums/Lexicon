import { createContext, useContext } from 'react'
import type { LibraryApi } from './librarySession'

export const LibraryContext = createContext<LibraryApi | null>(null)

export function useLibrary(): LibraryApi {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary must be used inside LibraryProvider')
  return ctx
}
