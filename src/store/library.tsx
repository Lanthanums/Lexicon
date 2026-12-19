import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { toast } from 'sonner'
import { learnThreshold } from '@/platform/libraryWorkers'
import { createDictionary } from '@/platform/dictionary'
import { librarySnapshots, type LibraryBootstrap } from '@/platform/librarySnapshots'
import type { LibrarySnapshot, LibraryState } from '@/types'
import { LibraryContext } from './libraryContext'
import { createLibrarySession } from './librarySession'

const feedback = {
  undone(recovered: boolean) {
    if (recovered) {
      toast.success('已恢复为独立单词', {
        description: '原关系已有后续变动，已保留这些变动。单词与学习记录已找回，请重新归组。', duration: 10000,
      })
    } else toast.success('已撤销')
  },
  undoFailed(error: unknown) {
    toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
  },
  applied(threshold: number) {
    toast.success(`阈值已调整为 ${threshold.toFixed(2)}`, {
      description: '新录入的词将按学习建议的阈值归组',
    })
  },
}

type LibraryProviderProps = { children: ReactNode } & (
  | { bootstrap: LibraryBootstrap }
  | { practice: LibraryState }
)

export function LibraryProvider(props: LibraryProviderProps) {
  const { children } = props
  const persist = 'bootstrap' in props
  const { state: initialState, snapshotAt, readIssue }: LibraryBootstrap = persist
    ? props.bootstrap
    : { state: props.practice, snapshotAt: 0 }
  const [session] = useState(() => createLibrarySession(initialState, feedback, persist ? librarySnapshots : undefined))
  const state = useSyncExternalStore(session.subscribe, session.actions.getCurrentState)
  const latestSnapshotAt = useRef(snapshotAt)
  const lastFlush = useRef<LibrarySnapshot | null>(readIssue ? state : null)

  useEffect(() => {
    const notice = { id: 'load-error', duration: 15000 }
    if (readIssue === 'unreadable') toast.error('未能读取词库，请在设置中检查备份。', notice)
    if (readIssue === 'desktop-unavailable') {
      toast.warning('未能读取桌面备份，已打开浏览器副本。请在编辑前核对词库。', notice)
    }
  }, [readIssue])

  useEffect(() => {
    if (!persist) return
    const flush = () => {
      const snapshot = session.actions.getCurrentState()
      if (lastFlush.current === snapshot) return
      lastFlush.current = snapshot
      latestSnapshotAt.current = Math.max(Date.now(), latestSnapshotAt.current + 1)
      void librarySnapshots.save(snapshot, latestSnapshotAt.current).then(result => {
        if (result === 'saved') return
        if (result !== 'browser-failed' && lastFlush.current === snapshot) lastFlush.current = null
        if (result === 'backup-failed') toast.error('自动备份失败，请手动导出词库', { id: 'backup-error' })
        else toast.error('词库未能保存，请立即导出备份', { id: 'storage-error' })
      })
    }
    const timer = window.setTimeout(flush, 180)
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
    }
  }, [state, persist, session])

  const { librarySignal, dictionarySignal } = session.actions
  useEffect(() => {
    const job = session.prepareSuggestion()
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
  }, [state.learning.addCount, state.learning.enabled, librarySignal, session])

  const dictionary = useMemo(
    () => createDictionary(dictionarySignal, session.actions.getCurrentState().settings.dictProviders),
    [session, dictionarySignal],
  )
  const api = useMemo(() => ({ state, ...session.actions, ...dictionary }), [state, session, dictionary])
  return <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
}
