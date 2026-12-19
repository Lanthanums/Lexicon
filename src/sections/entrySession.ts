import { createContext, useContext } from 'react'
import { showNotice, type NoticeKind, type NoticeOptions } from '@/components/ui/actionNotice'

export function createEntrySession() {
  let owner: symbol | undefined
  let dismiss: (() => void) | undefined

  return {
    claim(candidate: symbol) {
      if (owner !== undefined) return false
      owner = candidate
      return true
    },
    release(candidate: symbol) {
      if (owner === candidate) owner = undefined
    },
    notify(signal: AbortSignal, kind: NoticeKind, title: string, options?: NoticeOptions) {
      // A fresh toast gets its own timer after the previous entry notice is dismissed.
      if (signal.aborted) return
      dismiss?.()
      dismiss = showNotice(signal, kind, title, options)
    },
  }
}

export const EntrySessionContext = createContext<ReturnType<typeof createEntrySession> | null>(null)

export function useEntrySession() {
  const session = useContext(EntrySessionContext)
  if (!session) throw new Error('Entry controls must belong to a library entry session')
  return session
}
