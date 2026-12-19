import { changeProviders, type DictionaryChange } from '@/lib/dictionaryProviders'
import { recordSuggestion, type ThresholdRequest, type ThresholdSuggestion } from '@/lib/learn'
import { emptyLibrary } from '@/lib/libraryDefaults'
import { applyClusters, deleteManagedItem, editLibrary, type ClusterPreview, type DraftEdit, type ManagedKind } from '@/lib/libraryEdits'
import { dayKey } from '@/lib/localCalendar'
import { scheduleAnswer } from '@/lib/memorySchedule'
import { decodeLibrary } from '@/platform/decodeSnapshot'
import type { librarySnapshots } from '@/platform/librarySnapshots'
import type { LibraryState, Settings } from '@/types'

type LibraryImport = { operation: 'import'; text: string } | { operation: 'restore' }
export type LibraryImportResult = 'imported' | 'invalid' | 'too-large' | 'busy' | 'stale' | 'recovery-failed'

type Recovery = Pick<typeof librarySnapshots, 'loadBeforeImport' | 'saveBeforeImport' | 'importFits'>
interface Feedback {
  undone(recovered: boolean): void
  undoFailed(error: unknown): void
  applied(threshold: number): void
}

/** One private snapshot per provider. Reads during the same event see every committed change immediately. */
export function createLibrarySession(initialState: LibraryState, feedback: Feedback, recovery?: Recovery) {
  let current = structuredClone(initialState)
  let importing = false
  const listeners = new Set<() => void>()

  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function publish(next: LibraryState) {
    if (next === current) return
    current = next
    for (const listener of listeners) listener()
  }

  function commitEdit<T>(edit: ReturnType<typeof editLibrary<T>>) {
    publish(edit.after)
    let used = false
    function undo() {
      if (used) return
      try {
        const result = edit.undo(current)
        used = true
        publish(result.state)
        feedback.undone(result.recovered)
      } catch (error) {
        feedback.undoFailed(error)
      }
    }
    return { value: edit.value, undo }
  }

  function changeSettings(patch: Partial<Settings>) {
    publish({ ...current, settings: { ...current.settings, ...patch } })
  }

  function changeLearning(patch: Partial<LibraryState['learning']>) {
    publish({ ...current, learning: { ...current.learning, ...patch } })
  }

  function receiveSuggestion(count: number, request: ThresholdRequest, result: ThresholdSuggestion | null) {
    if (current.learning.addCount !== count || !current.learning.enabled) return
    publish({ ...current, learning: recordSuggestion(current.learning, request, result) })
  }

  async function replaceLibrary(source: LibraryImport): Promise<LibraryImportResult> {
    if (importing) return 'busy'
    importing = true
    try {
      // Capture before the async read so an edit during recovery cannot be replaced.
      const before = current
      const json = source.operation === 'import' ? source.text : await recovery?.loadBeforeImport()
      if (current !== before) return 'stale'
      if (!json) return 'invalid'
      let parsed: LibraryState
      try { parsed = decodeLibrary(json).state } catch { return 'invalid' }
      if (recovery) {
        if (!recovery.importFits(parsed)) return 'too-large'
        const result = await recovery.saveBeforeImport(before, () => current === before).catch(() => 'failed')
        if (result === 'stale' || current !== before) return 'stale'
        if (result !== 'saved') return 'recovery-failed'
      }
      publish(parsed)
      return 'imported'
    } finally {
      importing = false
    }
  }

  // Only these operations are published to UI consumers. Worker replies and subscriptions stay private to the provider.
  const actions = {
    getCurrentState: () => current,
    managementTransaction<T>(update: DraftEdit<T>) {
      return commitEdit(editLibrary(current, update))
    },
    deleteManaged(kind: ManagedKind, id: string) {
      return commitEdit(editLibrary(current, draft => deleteManagedItem(draft, kind, id),
        kind === 'word' ? id : undefined)).undo
    },
    recluster(preview: ClusterPreview) {
      return commitEdit(applyClusters(current, preview)).undo
    },
    changeDictionary(change: DictionaryChange) {
      const dictProviders = changeProviders(current.settings.dictProviders, change)
      if (dictProviders !== current.settings.dictProviders) changeSettings({ dictProviders })
    },
    setThreshold: (threshold: number) => changeSettings({ threshold }),
    updateSynonymSettings: (patch: Pick<Settings, 'synonymMode' | 'synonymApiKey'>) => changeSettings(patch),
    setLearningEnabled: (enabled: boolean) => changeLearning({ enabled }),
    applyTrace(id: string) {
      const trace = current.learning.traces.find(t => t.id === id)
      if (!trace) return
      publish({
        ...current,
        settings: { ...current.settings, threshold: trace.suggested },
        learning: {
          ...current.learning,
          traces: current.learning.traces.map(t => t.id === id ? { ...t, applied: true, ack: true } : t),
        },
      })
      feedback.applied(trace.suggested)
    },
    ackTrace(id: string) {
      changeLearning({ traces: current.learning.traces.map(t => t.id === id ? { ...t, ack: true } : t) })
    },
    removeTrace(id: string) {
      changeLearning({ traces: current.learning.traces.filter(t => t.id !== id) })
    },
    clearTraces: () => changeLearning({ traces: [] }),
    recordAnswer(id: string, correct: boolean) {
      if (!current.words[id]) return
      const stats = scheduleAnswer(current.stats[id], correct)
      const today = dayKey()
      const activity = current.activity[today] ?? { added: 0, reviewed: 0 }
      publish({
        ...current,
        stats: { ...current.stats, [id]: stats },
        activity: { ...current.activity, [today]: { ...activity, reviewed: activity.reviewed + 1 } },
      })
    },
    replaceLibrary,
    clearAll: () => publish(emptyLibrary()),
  }
  return { actions, subscribe, receiveSuggestion }
}

export type LibraryApi = ReturnType<typeof createLibrarySession>['actions'] & { state: LibraryState }
