import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { toast } from 'sonner'
import { learningProgress, thresholdRequest, type ThresholdSuggestion } from '@/lib/learn'
import { librarySnapshots } from '@/platform/librarySnapshots'
import type { LibraryState } from '@/types'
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

export function LibraryProvider({ children, initialState, snapshotAt = 0, preserveUnreadable = false, warnUnreadable = false, persist = true }: {
  children: ReactNode; initialState: LibraryState; snapshotAt?: number; preserveUnreadable?: boolean; warnUnreadable?: boolean; persist?: boolean
}) {
  const [session] = useState(() => createLibrarySession(initialState, feedback, persist ? librarySnapshots : undefined))
  const state = useSyncExternalStore(session.subscribe, session.actions.getCurrentState)
  const latestSnapshotAt = useRef(snapshotAt)
  const lastFlush = useRef<LibraryState | null>(preserveUnreadable ? state : null)

  useEffect(() => {
    if (warnUnreadable) toast.error('未能读取词库，请在设置中检查备份。', { id: 'load-error', duration: 15000 })
  }, [warnUnreadable])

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

  const lastLearned = useRef(state.learning.addCount)
  useEffect(() => {
    const count = state.learning.addCount
    if (!state.learning.enabled) { lastLearned.current = count; return }
    if (!count || learningProgress(count).cycle <= learningProgress(lastLearned.current).cycle) return
    lastLearned.current = count
    const request = thresholdRequest(session.actions.getCurrentState())
    const worker = new Worker(new URL('../lib/threshold.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<ThresholdSuggestion | null>) => {
      session.receiveSuggestion(count, request, event.data)
      worker.terminate()
    }
    worker.onerror = () => { worker.terminate(); toast.info('本次阈值建议未生成，录入与复习已保存') }
    worker.postMessage(request)
    return () => worker.terminate()
  }, [state.learning.addCount, state.learning.enabled, session])

  const api = useMemo(() => ({ state, ...session.actions }), [state, session])
  return <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
}
