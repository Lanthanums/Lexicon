import {scheduleAnswer,rateMastery} from '@/lib/memorySchedule'
import { archiveDissolvedRelations, reconcileRelations, undoPatch, restoreDeletedWord } from '@/lib/relations'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'
import type {
  DictProviderConfig,
  LearningTrace,
  LibraryState,
  Settings,
  WordGroup,
} from '@/types'
import type { ThresholdSuggestion } from '@/lib/learn'
import { migrateLibrary, normalizeState } from '@/lib/state'
import { BEFORE_IMPORT_KEY, EMPTY, MAX_SNAPSHOT_BYTES, STORAGE_KEY } from '@/lib/libraryDefaults'

/** local-date key YYYY-MM-DD (not UTC — the user's day rolls at midnight) */
export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** learner notifies only when the suggestion moves at least this much */
const LEARN_NOTIFY_DELTA = 0.02
/** learner runs after every N successful word adds */
const LEARN_EVERY = 50

interface LibraryApi {
  state: LibraryState
  getCurrentState: () => LibraryState
  applyManagement: (update: (draft: LibraryState) => void) => void
  managementTransaction: (update: (draft: LibraryState) => void) => () => void
  deleteManaged: (kind: 'word' | 'shape' | 'synonym' | 'custom', id: string) => () => void
  setMastery: (id: string, level: number) => void
  setThreshold: (t: number) => void
  updateSynonymSettings: (patch: Pick<Settings, 'synonymMode' | 'synonymApiKey'>) => void
  updateDictProvider: (id: string, patch: Partial<DictProviderConfig>) => void
  addDictProvider: (cfg: DictProviderConfig) => void
  removeDictProvider: (id: string) => void
  /** move a provider to the front of the chain, making it the primary */
  setPrimaryProvider: (id: string) => void
  /** Returns an undo callback; throws when the library changed during the preview. */
  recluster: (baseline: LibraryState, clusters: string[][]) => () => void
  setLearningEnabled: (on: boolean) => void
  applyTrace: (id: string) => void
  ackTrace: (id: string) => void
  removeTrace: (id: string) => void
  clearTraces: () => void
  recordAnswer: (id: string, correct: boolean) => void
  importState: (json: string) => Promise<boolean>
  clearAll: () => void
}

const LibraryContext = createContext<LibraryApi | null>(null)

function uid(): string {
  return (
    Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  ).toLowerCase()
}

function load(): LibraryState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY
    return migrateLibrary(normalizeState(JSON.parse(raw), EMPTY))

  } catch {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) localStorage.setItem('lexicon-unreadable-original', raw)
    } catch { /* original remains in browser storage or disk backups */ }
    queueMicrotask(() => toast.error('原词库未能读取，已保留恢复副本。请在设置中检查备份。', { id: 'load-error', duration: 15000 }))
    return EMPTY
  }
}

/* ---------- provider ---------- */

export function LibraryProvider({ children, initialState, snapshotAt = 0, preserveUnreadable = false, persist = true }: {
  children: ReactNode; initialState?: LibraryState; snapshotAt?: number; preserveUnreadable?: boolean; persist?: boolean
}) {
  const [state, setReactState] = useState<LibraryState>(() => initialState ? structuredClone(initialState) : load())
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
    if (preserveUnreadable) toast.error('未能读取词库，请在设置中检查备份。', { id: 'load-error', duration: 15000 })
  }, [preserveUnreadable])

  useEffect(() => {
    if (!persist) return
    const flush = () => {
      const snapshot = stateRef.current
      if (lastFlush.current === snapshot) return
      lastFlush.current = snapshot
      latestSnapshotAt.current = Math.max(Date.now(), latestSnapshotAt.current + 1)
      const raw = JSON.stringify({ ...snapshot, snapshotAt: latestSnapshotAt.current })
      let mirrored = false
      try {
        localStorage.setItem(STORAGE_KEY, raw)
        mirrored = true
      } catch { /* the desktop snapshot can hold larger libraries */ }
      const warn = () => toast.error('词库未能保存，请立即导出备份', { id: 'storage-error' })
      if (!window.lexicon) {
        if (!mirrored) warn()
        return
      }
      void window.lexicon.saveSnapshot(raw).catch(() => {
        if (lastFlush.current === snapshot) lastFlush.current = null
        if (mirrored) toast.error('自动备份失败，请手动导出词库', { id: 'backup-error' })
        else warn()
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

  const managementTransaction = useCallback((update: (draft: LibraryState) => void, recoverWordId?: string): (() => void) => {
    const before = stateRef.current
    const draft = structuredClone(before)
    update(draft)
    const reconciled = reconcileRelations(draft)
    archiveDissolvedRelations(before, reconciled)
    const after = normalizeState(reconciled, EMPTY, false)
    setState(after)
    let used = false
    return () => {
      if (used) return
      try { setState(normalizeState(undoPatch(before, after, stateRef.current), EMPTY)); used = true; toast.success('已撤销') }
      catch (error) {
        if (recoverWordId) {
          try {
            setState(normalizeState(restoreDeletedWord(before, stateRef.current, recoverWordId), EMPTY))
            used = true
            toast.success('已恢复为独立单词', { description: '原关系已有后续变动，已保留这些变动。单词与学习记录已找回，请重新归组。', duration: 10000 })
            return
          } catch (recoveryError) { toast.error(recoveryError instanceof Error ? recoveryError.message : '恢复失败，请检查备份'); return }
        }
        toast.error(error instanceof Error ? error.message : '无法撤销，当前数据已保留')
      }
    }
  }, [setState])
  const applyManagement = useCallback((update: (draft: LibraryState) => void) => { managementTransaction(update) }, [managementTransaction])
  const deleteManaged = useCallback((kind: 'word' | 'shape' | 'synonym' | 'custom', id: string) => managementTransaction(draft => {
    if (kind === 'word') {
      delete draft.words[id]; delete draft.stats[id]
      Object.values(draft.groups).forEach(group => { group.wordIds = group.wordIds.filter(wid => wid !== id) })
      Object.values(draft.synonymSets).forEach(group => { group.wordIds = group.wordIds.filter(wid => wid !== id) })
      Object.values(draft.customSets ?? {}).forEach(group => { group.wordIds = group.wordIds.filter(wid => wid !== id) })
    } else if (kind === 'shape') delete draft.groups[id]
    else if (kind === 'synonym') delete draft.synonymSets[id]
    else if (draft.customSets) delete draft.customSets[id]
  }, kind === 'word' ? id : undefined), [managementTransaction])
  const setMastery = useCallback((id: string, level: number) => {
    if (!Number.isInteger(level) || level < 0 || level > 5) return
    setState(prev=>!prev.words[id]?prev:({...prev,stats:{...prev.stats,[id]:rateMastery(prev.stats[id],level)}}))
  }, [setState])

  const lastLearned = useRef(state.learning.addCount)
  useEffect(() => {
    const count = state.learning.addCount
    if (!state.learning.enabled) { lastLearned.current=count; return }
    if (!count || Math.floor(count / LEARN_EVERY) <= Math.floor(lastLearned.current / LEARN_EVERY)) return
    lastLearned.current = count
    const snapshot = stateRef.current
    const words = Object.values(snapshot.words).slice(-300)
    const worker = new Worker(new URL('../lib/threshold.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<ThresholdSuggestion | null>) => {
      const sug = event.data
      setState(prev => {
        if (prev.learning.addCount !== count) return prev
        const trace: LearningTrace = {
          id: uid(), at: Date.now(), previous: snapshot.settings.threshold,
          suggested: sug?.suggested ?? snapshot.settings.threshold, f1: sug?.f1 ?? 0,
          wordCount: words.length, groupCount: new Set(words.map(w => w.groupId)).size,
          applied: false, ack: !(sug && Math.abs(sug.suggested - snapshot.settings.threshold) >= LEARN_NOTIFY_DELTA),
        }
        return { ...prev, learning: { ...prev.learning, traces: [trace, ...prev.learning.traces].slice(0, 20) } }
      })
      worker.terminate()
    }
    worker.onerror = () => { worker.terminate(); toast.info('本次阈值建议未生成，录入与复习已保存') }
    worker.postMessage({ words, groups: snapshot.groups, threshold: snapshot.settings.threshold })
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

  const updateDictProvider = useCallback(
    (id: string, patch: Partial<DictProviderConfig>) => {
      setState((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          dictProviders: prev.settings.dictProviders.map((p) =>
            p.id === id ? { ...p, ...patch } : p,
          ),
        },
      }))
    },
    [setState],
  )

  const addDictProvider = useCallback((cfg: DictProviderConfig) => {
    setState((prev) => {
      // custom providers slot in before the slow wiktionary fallback
      const list = [...prev.settings.dictProviders]
      const wIdx = list.findIndex((p) => p.id === 'wiktionary')
      if (wIdx >= 0) list.splice(wIdx, 0, cfg)
      else list.push(cfg)
      return { ...prev, settings: { ...prev.settings, dictProviders: list } }
    })
  }, [setState])

  const removeDictProvider = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        dictProviders: prev.settings.dictProviders.filter((p) => p.id !== id),
      },
    }))
  }, [setState])

  const setPrimaryProvider = useCallback((id: string) => {
    setState((prev) => {
      const list = prev.settings.dictProviders
      const idx = list.findIndex((p) => p.id === id)
      if (idx <= 0) return prev
      const next = [...list]
      const [p] = next.splice(idx, 1)
      next.unshift(p)
      return { ...prev, settings: { ...prev.settings, dictProviders: next } }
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

  const recluster = useCallback((baseline: LibraryState, clusters: string[][]) => {
    const prev = stateRef.current
    if (prev.words !== baseline.words || prev.groups !== baseline.groups ||
        prev.settings.threshold !== baseline.settings.threshold) {
      throw new Error('计算期间词库或阈值发生变化，请重新分组')
    }
    // A transaction keeps names in the relation archive and makes the change undoable.
    return managementTransaction(draft => {
      const groups: Record<string, WordGroup> = {}
      for (const cluster of clusters) {
        const existing = draft.groups[draft.words[cluster[0]].groupId]
        const preserved = !!existing && (
          existing.wordIds.length === cluster.length &&
          cluster.every(id => draft.words[id].groupId === existing.id)
        )
        const group = preserved ? existing : { id: crypto.randomUUID(), manual: false, createdAt: Date.now() }
        groups[group.id] = { ...group, wordIds: cluster, kind: cluster.length > 1 ? 'confusable' : 'single' }
        for (const id of cluster) draft.words[id].groupId = group.id
      }
      draft.groups = groups
    })
  }, [managementTransaction])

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

  const importState = useCallback(async (json: string): Promise<boolean> => {
    if (importing.current) return false
    importing.current = true
    try {
      const parsed = migrateLibrary(normalizeState(JSON.parse(json), EMPTY))
      if (window.lexicon && new Blob([JSON.stringify(parsed)]).size > MAX_SNAPSHOT_BYTES - 64) {
        toast.error('词库超过桌面快照的 32 MiB 容量')
        return false
      }
      const before = stateRef.current
      if (persist) {
        const previous = JSON.stringify(before)
        let savedToDisk = false
        if (window.lexicon) {
          try { await window.lexicon.saveBeforeImport(previous); savedToDisk = true }
          catch { /* the browser mirror is a fallback for smaller libraries */ }
        }
        if (stateRef.current !== before) {
          toast.error('备份期间词库发生变化，请重新导入')
          return false
        }
        try { localStorage.setItem(BEFORE_IMPORT_KEY, previous) }
        catch {
          if (!savedToDisk) return false
          localStorage.removeItem(BEFORE_IMPORT_KEY)
        }
      }
      setState(parsed)
      return true
    } catch {
      return false
    } finally {
      importing.current = false
    }
  }, [setState, persist])

  const clearAll = useCallback(() => setState(EMPTY), [setState])

  const api = useMemo<LibraryApi>(
    () => ({
      state,
      getCurrentState, applyManagement, managementTransaction, deleteManaged, setMastery,
      setThreshold,
      updateSynonymSettings,
      updateDictProvider,
      addDictProvider,
      removeDictProvider,
      setPrimaryProvider,
      recluster,
      setLearningEnabled,
      applyTrace,
      ackTrace,
      removeTrace,
      clearTraces,
      recordAnswer,
      importState,
      clearAll,
    }),
    [
      state,
      getCurrentState, applyManagement, managementTransaction, deleteManaged, setMastery,
      setThreshold,
      updateSynonymSettings,
      updateDictProvider,
      addDictProvider,
      removeDictProvider,
      setPrimaryProvider,
      recluster,
      setLearningEnabled,
      applyTrace,
      ackTrace,
      removeTrace,
      clearTraces,
      recordAnswer,
      importState,
      clearAll,
    ],
  )

  return (
    <LibraryContext.Provider value={api}>{children}</LibraryContext.Provider>
  )
}

export function useLibrary(): LibraryApi {
  const ctx = useContext(LibraryContext)
  if (!ctx) throw new Error('useLibrary must be used inside LibraryProvider')
  return ctx
}
