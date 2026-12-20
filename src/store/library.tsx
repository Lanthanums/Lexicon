import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { toast } from 'sonner'
import { learnThreshold } from '@/platform/libraryWorkers'
import { createDictionary } from '@/platform/dictionary'
import type { LibraryState } from '@/types'
import { LibraryContext } from './libraryContext'
import { openLibrary, type WorkspaceLibrary } from './openLibrary'

type LibraryProviderProps = { children: ReactNode } & (
  | { library: WorkspaceLibrary }
  | { practice: LibraryState }
)

export function LibraryProvider(props: LibraryProviderProps) {
  const { children } = props
  const [{ session, watch }] = useState(() => 'practice' in props
    ? openLibrary({ practice: props.practice })
    : props.library)
  const state = useSyncExternalStore(session.subscribe, session.actions.getCurrentState)
  useEffect(() => watch?.(), [watch])

  const job = session.getPendingSuggestion()
  useEffect(() => {
    if (!job) return
    const controller = new AbortController()
    const { signal } = controller
    void learnThreshold(job.request, signal).then(
      result => { if (!signal.aborted) job.complete(result) },
      () => {
        if (!signal.aborted && job.fail()) toast.info('本次阈值建议未生成，录入与复习已保存')
      },
    )
    return () => controller.abort()
  }, [job])

  const { dictionarySignal } = session.actions
  const dictionary = useMemo(
    () => createDictionary(dictionarySignal, session.actions.getCurrentState().settings.dictProviders),
    [session, dictionarySignal],
  )
  const api = useMemo(() => ({ state, ...session.actions, ...dictionary }), [state, session, dictionary])
  return <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
}
