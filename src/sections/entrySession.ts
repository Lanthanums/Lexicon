import { createContext, useContext } from 'react'
import { toast, type ExternalToast } from 'sonner'

type NoticeKind = 'success' | 'info' | 'error'

export function createEntrySession() {
  let owner: symbol | undefined
  let notice: string | number | undefined

  function clearNotice() {
    if (notice !== undefined) toast.dismiss(notice)
    notice = undefined
  }

  return {
    claim(candidate: symbol) {
      if (owner !== undefined) return false
      owner = candidate
      return true
    },
    release(candidate: symbol) {
      if (owner === candidate) owner = undefined
    },
    notify(kind: NoticeKind, title: string, options?: ExternalToast) {
      // A fresh toast gets its own timer after the previous entry notice is dismissed.
      clearNotice()
      notice = toast[kind](title, options)
    },
    clearNotice,
  }
}

export const EntrySessionContext = createContext<ReturnType<typeof createEntrySession> | null>(null)

export function useEntrySession() {
  const session = useContext(EntrySessionContext)
  if (!session) throw new Error('Entry controls must belong to a library entry session')
  return session
}
