import { saveEntryBatch, type EntryOptions } from '@/lib/batchEntry'
import type { EntryBatch } from '@/lib/entryLookup'
import { changeProviders, type DictionaryChange } from '@/lib/dictionaryProviders'
import { mergeGroups, removeGroupMember } from '@/lib/grouping'
import { saveManagementEdits, type EditorDraft } from '@/lib/managementEdits'
import { learningProgress, recordSuggestion, thresholdRequest, type ThresholdRequest, type ThresholdSuggestion } from '@/lib/learn'
import { copyLibrary, emptyLibrary, isSynonymKey } from '@/lib/libraryDefaults'
import {
  applyClusters, deleteManagedItem, editLibrary, finalizeLibraryDraft, replaceDefinition, StaleDefinition,
  type ClusterPreview, type DraftEdit, type ManagedKind,
} from '@/lib/libraryEdits'
import { recordReviews, type ReviewResult } from '@/lib/memorySchedule'
import { isShapeThreshold } from '@/lib/similarity'
import { decodeLibrary, decodeRecovery, type RecoveryCopies } from '@/lib/state'
import type { DragItem, GroupKind, GroupRef, LearningTrace, LibrarySnapshot, LibraryState, LookupResult, Settings, WordSnapshot } from '@/types'

export type ChooseRecovery = (copies: Record<keyof RecoveryCopies, LibrarySnapshot>) => Promise<keyof RecoveryCopies | null>
export type LibraryImport =
  | { operation: 'import'; text: string; includeServices?: boolean }
  | { operation: 'restore'; choose?: ChooseRecovery }
export type LibraryImportResult =
  | 'imported' | 'invalid' | 'too-large' | 'busy' | 'draft-open' | 'stale'
  | 'cancelled' | 'missing' | 'read-failed' | 'recovery-failed' | 'rollback-failed'

interface Recovery {
  importFits(state: LibrarySnapshot): boolean
  loadBeforeImport(): Promise<RecoveryCopies>
  prepareBeforeImport(state: LibrarySnapshot): Promise<{ commit(): boolean; rollback(): Promise<void> }>
}

async function readRecovery(recovery: Recovery, choose: ChooseRecovery | undefined, stillCurrent: () => boolean) {
  const copies = await recovery.loadBeforeImport().catch(() => undefined)
  if (!copies) return 'read-failed' as const
  const decoded = decodeRecovery(copies)
  if (typeof decoded === 'string') return decoded
  if ('state' in decoded) return decoded.state
  if (!choose || !stillCurrent()) return 'cancelled' as const
  const choice = await choose({ mirror: snapshot(decoded.mirror), disk: snapshot(decoded.disk) })
  return choice === 'mirror' || choice === 'disk' ? decoded[choice] : 'cancelled' as const
}

interface Feedback {
  undone(recovered: boolean): void
  undoFailed(error: unknown): void
  applied(threshold: number): void
}

// Freeze only the new JSON graph. A transaction may retain draft rows, even inside shallow-frozen inputs.
function snapshot(state: LibrarySnapshot, previous?: LibrarySnapshot) {
  const seen = new Set<object>()
  const pending: object[] = []
  function visit<T extends object>(node: T, prior?: T) {
    Object.freeze(node)
    for (const key in node) {
      const child = node[key]
      if (child && typeof child === 'object' && child !== prior?.[key] && Object.hasOwn(node, key)) {
        pending.push(child)
      }
    }
  }
  visit(state, previous)
  while (pending.length) {
    const node = pending.pop()!
    if (seen.has(node)) continue
    seen.add(node)
    // Reviews copy two tables. Unchanged words and days still belong to the previous frozen graph.
    if (node === state.stats) visit(state.stats, previous?.stats)
    else if (node === state.activity) visit(state.activity, previous?.activity)
    else visit(node)
  }
  return state
}

/** The decoder may transfer its private graph. Copy borrowed inputs before freezing anything. */
export function createLibrarySession(
  initial: LibrarySnapshot | { owned: LibraryState }, feedback: Feedback, recovery?: Recovery,
) {
  let current = snapshot('words' in initial ? copyLibrary(initial) : initial.owned)
  // A replacement ends the lifetime of work issued against the previous library, even if IDs match.
  let lifetime = new AbortController()
  let dictionaryLifetime = new AbortController()
  let learnedCycle = learningProgress(current.learning.addCount).cycle
  let pendingSuggestion: ReturnType<typeof suggestionJob> | undefined
  let importing = false
  const listeners = new Set<() => void>()
  const openDrafts = new Set<symbol>()

  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function publish(next: LibrarySnapshot, change: 'edit' | 'replace' = 'edit') {
    if (next === current) return
    const before = current
    const resetDictionary = change === 'replace' || next.settings.dictProviders !== before.settings.dictProviders
    current = snapshot(next, before)
    refreshSuggestion(before, change === 'replace')
    // Abort handlers can read the session synchronously. Publish both new scopes first.
    const oldLibrary = change === 'replace' ? lifetime : undefined
    const oldDictionary = resetDictionary ? dictionaryLifetime : undefined
    if (oldLibrary) lifetime = new AbortController()
    if (oldDictionary) dictionaryLifetime = new AbortController()
    oldLibrary?.abort()
    oldDictionary?.abort()
    for (const listener of listeners) listener()
  }

  // Word and group drafts own membership and addition counts. The session owns
  // settings and trace rows, whose identity survives unrelated edits and undo.
  function publishDraft(draft: LibraryState) {
    const { learning, settings } = current
    const { addCount } = draft.learning
    const next = {
      ...draft,
      settings,
      learning: addCount === learning.addCount ? learning : { ...learning, addCount },
    }
    publish(next)
    return next
  }

  function commitEdit<T>(edit: ReturnType<typeof editLibrary<T>>) {
    const { signal } = lifetime
    publishDraft(edit.after)
    let used = false
    // Only an exact restoration permits an open editor to restore local membership.
    function undo(): 'restored' | 'independent' | 'unchanged' {
      if (used || signal.aborted) return 'unchanged'
      try {
        const result = edit.undo(current)
        used = true
        publishDraft(result.state)
        feedback.undone(result.recovered)
        return result.recovered ? 'independent' : 'restored'
      } catch (error) {
        feedback.undoFailed(error)
        return 'unchanged'
      }
    }
    return { value: edit.value, undo }
  }

  // Manual group changes give displaced words fresh singleton IDs. Removal and recovery
  // retain their historical deterministic IDs, including collision handling.
  function editGroup<T>(update: DraftEdit<T>) {
    return commitEdit(editLibrary(current, update, { newSingletonId: () => crypto.randomUUID() }))
  }

  // After a failed startup read, a new snapshot also grants permission to overwrite
  // the fallback. A successful confirmation of an unchanged setting is not an edit.
  function changeSetting<K extends keyof Settings>(field: K, value: LibrarySnapshot['settings'][K]) {
    if (current.settings[field] === value) return
    publish({ ...current, settings: { ...current.settings, [field]: value } })
  }

  function changeLearning(patch: Partial<LibrarySnapshot['learning']>) {
    publish({ ...current, learning: { ...current.learning, ...patch } })
  }

  function refreshSuggestion(before: LibrarySnapshot, replacing: boolean) {
    const { enabled, addCount } = current.learning
    const cycle = learningProgress(addCount).cycle
    if (replacing || !enabled) {
      learnedCycle = cycle
      pendingSuggestion = undefined
      return
    }
    if (!addCount || cycle <= learnedCycle) return
    const active = addCount === before.learning.addCount ? pendingSuggestion?.request : undefined
    if (active && before.words === current.words && active.threshold === current.settings.threshold) return
    const request = thresholdRequest(current, active)
    if (request !== active) pendingSuggestion = suggestionJob(request, cycle)
  }

  /** Only the latest sample can consume the cycle, even before a worker receives cancellation. */
  function suggestionJob(request: ThresholdRequest, cycle: number) {
    function settle(): boolean {
      if (pendingSuggestion?.request !== request) return false
      pendingSuggestion = undefined
      learnedCycle = cycle
      return true
    }
    return {
      request,
      complete(result: ThresholdSuggestion | null) {
        if (settle()) publish({ ...current, learning: recordSuggestion(current.learning, request, result) })
      },
      fail: settle,
    }
  }

  async function replaceLibrary(source: LibraryImport): Promise<LibraryImportResult> {
    if (!recovery) return 'invalid'
    if (importing) return 'busy'
    if (openDrafts.size) return 'draft-open'
    importing = true
    try {
      // Capture before the async read so an edit during recovery cannot be replaced.
      const before = current
      const stillCurrent = () => current === before && !openDrafts.size
      const interruption = () => openDrafts.size ? 'draft-open' as const : 'stale' as const
      let parsed: LibraryState
      if (source.operation === 'import') {
        try {
          parsed = decodeLibrary(source.text, { local: before.settings, includeServices: source.includeServices }).state
        } catch { return 'invalid' }
      } else {
        const restored = await readRecovery(recovery, source.choose, stillCurrent)
        if (!stillCurrent()) return interruption()
        if (typeof restored === 'string') return restored
        parsed = restored
      }
      if (!recovery.importFits(parsed)) return 'too-large'
      const staged = await recovery.prepareBeforeImport(before).catch(() => null)
      // A promise continuation here would allow an edit to invalidate an already accepted backup.
      if (staged && stillCurrent() && staged.commit()) {
        publish(parsed, 'replace')
        return 'imported'
      }
      const reason = stillCurrent() ? 'recovery-failed' : interruption()
      try { await staged?.rollback() } catch { return 'rollback-failed' }
      return reason
    } finally {
      importing = false
    }
  }

  // Only these operations are published to UI consumers. Worker replies and subscriptions stay private to the provider.
  const actions = {
    get librarySignal() { return lifetime.signal },
    get dictionarySignal() { return dictionaryLifetime.signal },
    getCurrentState: () => current,
    // A draft has no published snapshot yet. Keep a pending replacement from silently retargeting it.
    protectDraft() {
      const token = Symbol()
      openDrafts.add(token)
      return () => { openDrafts.delete(token) }
    },
    saveEntryBatch(batch: EntryBatch, options: EntryOptions) {
      // A reset also changes the dictionary scope. Never replay an outstanding
      // decision against a new library or use evidence from removed providers.
      return saveEntryBatch(batch, {
        ...options,
        signal: AbortSignal.any([options.signal, dictionaryLifetime.signal]),
        getCurrentState: () => current,
        commit: draft => publishDraft(finalizeLibraryDraft(current, draft)),
      })
    },
    replaceDefinition(word: WordSnapshot, result: LookupResult, owner: AbortSignal) {
      if (owner !== dictionaryLifetime.signal) throw new StaleDefinition()
      return commitEdit(editLibrary(current, draft => replaceDefinition(draft, word, result)))
    },
    mergeGroups(source: DragItem, target: GroupRef, kind: GroupKind) {
      return editGroup(draft => mergeGroups(draft, source, target, kind))
    },
    saveDraft(changes: EditorDraft) {
      return editGroup(draft => saveManagementEdits(draft, changes))
    },
    removeGroupMember(ref: GroupRef, wordId: string) {
      return commitEdit(editLibrary(current, draft => removeGroupMember(draft, ref, wordId)))
    },
    deleteManaged(kind: ManagedKind, id: string) {
      return commitEdit(editLibrary(current, draft => deleteManagedItem(draft, kind, id),
        { recoverWordId: kind === 'word' ? id : undefined })).undo
    },
    recluster(preview: ClusterPreview) {
      return commitEdit(applyClusters(current, preview)).undo
    },
    changeDictionary(change: DictionaryChange, owner: AbortSignal) {
      // An occurrence key can refer to a different row after removal or promotion.
      if (owner !== dictionaryLifetime.signal) return false
      const providers = changeProviders(current.settings.dictProviders, change)
      if (!providers) return false
      changeSetting('dictProviders', providers)
      return true
    },
    setThreshold(threshold: number) {
      if (isShapeThreshold(threshold)) changeSetting('threshold', threshold)
    },
    setSynonymMode: (synonymMode: NonNullable<Settings['synonymMode']>) => changeSetting('synonymMode', synonymMode),
    setSynonymApiKey(input: string) {
      const synonymApiKey = input.trim()
      if (!isSynonymKey(synonymApiKey)) return false
      if (synonymApiKey || current.settings.synonymApiKey !== undefined) changeSetting('synonymApiKey', synonymApiKey)
      return true
    },
    setLearningEnabled(enabled: boolean) {
      if (enabled !== current.learning.enabled) changeLearning({ enabled })
    },
    applyTrace(trace: Readonly<LearningTrace>) {
      const { traces } = current.learning
      if (!traces.includes(trace) || !isShapeThreshold(trace.suggested)) return
      publish({
        ...current,
        settings: { ...current.settings, threshold: trace.suggested },
        learning: {
          ...current.learning,
          traces: traces.map(t => t === trace ? { ...t, applied: true, ack: true } : t),
        },
      })
      feedback.applied(trace.suggested)
    },
    ackTrace(trace: Readonly<LearningTrace>) {
      const { traces } = current.learning
      if (trace.ack || !traces.includes(trace)) return
      changeLearning({ traces: traces.map(t => t === trace ? { ...t, ack: true } : t) })
    },
    removeTrace(trace: Readonly<LearningTrace>) {
      const { traces } = current.learning
      if (traces.includes(trace)) changeLearning({ traces: traces.filter(t => t !== trace) })
    },
    clearTraces() {
      if (current.learning.traces.length) changeLearning({ traces: [] })
    },
    recordAnswers(results: readonly ReviewResult[]) {
      publish(recordReviews(current, results))
    },
    replaceLibrary,
    clearAll: () => publish(emptyLibrary(), 'replace'),
  }
  return { actions, subscribe, getPendingSuggestion: () => pendingSuggestion }
}

export type LibraryApi = ReturnType<typeof createLibrarySession>['actions'] & { readonly state: LibrarySnapshot }
