import { changeProviders, type DictionaryChange } from '@/lib/dictionaryProviders'
import { scheduleAnswer } from '@/lib/memorySchedule'
import { dayKey } from '@/lib/localCalendar'
import { LibraryContext, type LibraryApi, type LibraryImport, type LibraryImportResult } from './libraryContext'
import { applyClusters, deleteManagedItem, editLibrary, type ClusterPreview, type DraftEdit, type ManagedKind } from '@/lib/libraryEdits'
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import type {
  LearningTrace,
  LibraryState,
  Settings,
} from '@/types'
import { learningProgress, recordSuggestion, thresholdRequest, type ThresholdSuggestion } from '@/lib/learn'
import { emptyLibrary } from '@/lib/libraryDefaults'
import { decodeLibrary, librarySnapshots } from '@/platform/librarySnapshots'

export function LibraryProvider({ children, initialState, snapshotAt = 0, preserveUnreadable = false, warnUnreadable = false, persist = true }: {
  children: ReactNode; initialState: LibraryState; snapshotAt?: number; preserveUnreadable?: boolean; warnUnreadable?: boolean; persist?: boolean
}) {
  const [state, setReactState] = useState<LibraryState>(() => structuredClone(initialState))
  const stateRef = useRef(state)
  const getCurrentState = useCallback(() => stateRef.current, [])
  const importing = useRef(false)
  const latestSnapshotAt = useRef(snapshotAt)
  const lastFlush = useRef<LibraryState | null>(preserveUnreadable ? state : null)
  // Transactions run once, synchronously, so callers get the actual add result.
  const setState = useCallback((update: LibraryState | ((prev: LibraryState) => LibraryState)) => {
    const next = typeof update === 'function' ? update(stateRef.current) : update
    stateRef.current = next
    setReactState(next)
  }, [])

  useEffect(() => {
    if (warnUnreadable) toast.error('未能读取词库，请在设置中检查备份。', { id: 'load-error', duration: 15000 })
  }, [warnUnreadable])

  useEffect(() => {
    if (!persist) return
    const flush = () => {
      const snapshot = stateRef.current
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
  }, [state, persist])

  const commitEdit = useCallback(<T,>(edit: ReturnType<typeof editLibrary<T>>) => {
    setState(edit.after)
    let used = false
    const undo = () => {
      if (used) return
      try {
        const result = edit.undo(stateRef.current)
        setState(result.state)
        used = true
        if (result.recovered) {
          toast.success('已恢复为独立单词', {
            description: '原关系已有后续变动，已保留这些变动。单词与学习记录已找回，请重新归组。', duration: 10000,
          })
        } else toast.success('已撤销')
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
      }
    }
    return { value: edit.value, undo }
  }, [setState])

  const managementTransaction = useCallback(<T,>(update: DraftEdit<T>) =>
    commitEdit(editLibrary(stateRef.current, update)), [commitEdit])

  const deleteManaged = useCallback((kind: ManagedKind, id: string) =>
    commitEdit(editLibrary(stateRef.current, draft => deleteManagedItem(draft, kind, id),
      kind === 'word' ? id : undefined)).undo, [commitEdit])

  const recluster = useCallback((preview: ClusterPreview) =>
    commitEdit(applyClusters(stateRef.current, preview)).undo, [commitEdit])

  const lastLearned = useRef(state.learning.addCount)
  useEffect(() => {
    const count = state.learning.addCount
    if (!state.learning.enabled) { lastLearned.current=count; return }
    if (!count || learningProgress(count).cycle <= learningProgress(lastLearned.current).cycle) return
    lastLearned.current = count
    const request = thresholdRequest(stateRef.current)
    const worker = new Worker(new URL('../lib/threshold.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<ThresholdSuggestion | null>) => {
      setState(prev => prev.learning.addCount !== count ? prev : {
        ...prev, learning: recordSuggestion(prev.learning, request, event.data),
      })
      worker.terminate()
    }
    worker.onerror = () => { worker.terminate(); toast.info('本次阈值建议未生成，录入与复习已保存') }
    worker.postMessage(request)
    return () => worker.terminate()
  }, [state.learning.addCount, state.learning.enabled, setState])

  const applyTrace = useCallback((id: string) => {
    let applied: LearningTrace | undefined
    setState((prev) => {
      const tr = prev.learning.traces.find((t) => t.id === id)
      if (!tr) return prev
      applied = tr
      return {
        ...prev,
        settings: { ...prev.settings, threshold: tr.suggested },
        learning: {
          ...prev.learning,
          traces: prev.learning.traces.map((t) =>
            t.id === id ? { ...t, applied: true, ack: true } : t,
          ),
        },
      }
    })
    if (applied)
      toast.success(`阈值已调整为 ${applied.suggested.toFixed(2)}`, {
        description: '新录入的词将按学习建议的阈值归组',
      })
  }, [setState])

  const ackTrace = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      learning: {
        ...prev.learning,
        traces: prev.learning.traces.map((t) =>
          t.id === id ? { ...t, ack: true } : t,
        ),
      },
    }))
  }, [setState])

  const changeDictionary = useCallback((change: DictionaryChange) => {
    setState(prev => {
      const dictProviders = changeProviders(prev.settings.dictProviders, change)
      return dictProviders === prev.settings.dictProviders ? prev : {
        ...prev, settings: { ...prev.settings, dictProviders },
      }
    })
  }, [setState])

  const setThreshold = useCallback((t: number) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, threshold: t },
    }))
  }, [setState])

  const updateSynonymSettings = useCallback((patch: Pick<Settings, 'synonymMode' | 'synonymApiKey'>) => {
    setState(prev => ({ ...prev, settings: { ...prev.settings, ...patch } }))
  }, [setState])

  const setLearningEnabled = useCallback((on: boolean) => {
    setState((prev) => ({
      ...prev,
      learning: { ...prev.learning, enabled: on },
    }))
  }, [setState])

  const removeTrace = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      learning: {
        ...prev.learning,
        traces: prev.learning.traces.filter((t) => t.id !== id),
      },
    }))
  }, [setState])

  const clearTraces = useCallback(() => {
    setState((prev) => ({
      ...prev,
      learning: { ...prev.learning, traces: [] },
    }))
  }, [setState])

  const recordAnswer = useCallback((id: string, correct: boolean) => {
    setState((prev) => {
      if(!prev.words[id])return prev
      const stats = scheduleAnswer(prev.stats[id],correct)
      const today = dayKey()
      const act = prev.activity[today] ?? { added: 0, reviewed: 0 }
      return {
        ...prev,
        stats: { ...prev.stats, [id]: stats },
        activity: {
          ...prev.activity,
          [today]: { ...act, reviewed: act.reviewed + 1 },
        },
      }
    })
  }, [setState])

  const replaceLibrary = useCallback(async (source: LibraryImport): Promise<LibraryImportResult> => {
    if (importing.current) return 'busy'
    importing.current = true
    try {
      // Own the entire interval from confirmation through reading the recovery copy and saving a new one.
      const before = stateRef.current
      const json = source.operation === 'import' ? source.text : await librarySnapshots.loadBeforeImport()
      if (stateRef.current !== before) return 'stale'
      if (!json) return 'invalid'
      let parsed: LibraryState
      try { parsed = decodeLibrary(json).state } catch { return 'invalid' }
      if (!librarySnapshots.importFits(parsed)) return 'too-large'

      if (persist) {
        const result = await librarySnapshots
          .saveBeforeImport(before, () => stateRef.current === before)
          .catch(() => 'failed' as const)
        if (result === 'stale' || stateRef.current !== before) return 'stale'
        if (result !== 'saved') return 'recovery-failed'
      }
      setState(parsed)
      return 'imported'
    } finally {
      importing.current = false
    }
  }, [setState, persist])

  const clearAll = useCallback(() => setState(emptyLibrary()), [setState])

  const api = useMemo<LibraryApi>(
    () => ({
      state,
      getCurrentState, managementTransaction, deleteManaged,
      setThreshold,
      updateSynonymSettings,
      changeDictionary,
      recluster,
      setLearningEnabled,
      applyTrace,
      ackTrace,
      removeTrace,
      clearTraces,
      recordAnswer,
      replaceLibrary,
      clearAll,
    }),
    [
      state,
      getCurrentState, managementTransaction, deleteManaged,
      setThreshold,
      updateSynonymSettings,
      changeDictionary,
      recluster,
      setLearningEnabled,
      applyTrace,
      ackTrace,
      removeTrace,
      clearTraces,
      recordAnswer,
      replaceLibrary,
      clearAll,
    ],
  )

  return (
    <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
  )
}
