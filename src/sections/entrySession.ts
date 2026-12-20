import { createContext, useContext } from 'react'
import { showNotice, type NoticeKind, type NoticeOptions } from '@/components/ui/actionNotice'
import type { EntryReviewAnswer, EntryReviewTask } from '@/lib/batchEntry'

export type EntryPrompt = EntryReviewTask & {
  step: number
  answer: (value: EntryReviewAnswer) => boolean
}

export function createEntrySession() {
  let active: AbortController | undefined
  let step = 0
  let dismiss: (() => void) | undefined

  return {
    begin(present: (prompt: EntryPrompt) => void) {
      if (active) return
      const batch = new AbortController()
      active = batch
      let pending: ((value: EntryReviewAnswer | undefined) => void) | undefined

      return {
        signal: batch.signal,
        review(task: EntryReviewTask) {
          batch.signal.throwIfAborted()
          if (pending) throw new Error('An entry review is already open')
          return new Promise<EntryReviewAnswer | undefined>(resolve => {
            pending = resolve
            present({
              ...task,
              step: ++step,
              answer(value) {
                // A late click must not answer a later question in this batch.
                if (pending !== resolve) return false
                pending = undefined
                resolve(value)
                return true
              },
            })
          })
        },
        close() {
          if (active !== batch) return
          active = undefined
          const finish = pending
          pending = undefined
          batch.abort()
          finish?.(undefined)
        },
      }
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
