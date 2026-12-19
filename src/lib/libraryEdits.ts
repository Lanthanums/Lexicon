import type { GroupKind, LibraryState, WordGroup } from '../types'
import { EMPTY } from './libraryDefaults'
import { archiveDissolvedRelations, relationTable, repairRelations, restoreDeletedWord, undoPatch } from './relations'
import { normalizeState } from './state'

export type DraftEdit<T> = (draft: LibraryState) => T & (T extends PromiseLike<unknown> ? never : unknown)
export type ManagedKind = GroupKind | 'word'

/** Validate a private draft before publishing it. Undo is relative to the latest library. */
export function editLibrary<T>(before: LibraryState, edit: DraftEdit<T>, recoverWordId?: string) {
  const draft = structuredClone(before)
  const value = edit(draft)
  repairRelations(draft)
  archiveDissolvedRelations(before, draft)
  const after = normalizeState(draft, EMPTY, false)

  function undo(current: LibraryState) {
    try {
      const state = normalizeState(undoPatch(before, after, current), EMPTY, false)
      return { state, recovered: false }
    } catch (error) {
      if (!recoverWordId) throw error
      const state = normalizeState(restoreDeletedWord(before, current, recoverWordId), EMPTY)
      return { state, recovered: true }
    }
  }
  return { value, after, undo }
}

export function deleteManagedItem(draft: LibraryState, kind: ManagedKind, id: string) {
  if (kind === 'word') {
    delete draft.words[id]
    delete draft.stats[id]
  } else {
    delete relationTable(draft, kind)[id]
  }
}

export interface ClusterPreview {
  words: LibraryState['words']
  groups: LibraryState['groups']
  threshold: number
  clusters?: string[][]
}

export function matchesPreview(preview: ClusterPreview | null, state: LibraryState, threshold = state.settings.threshold) {
  return preview?.words === state.words && preview.groups === state.groups && preview.threshold === threshold
}

/** Check object identity before cloning. A review-only stats update is safe. */
export function applyClusters(current: LibraryState, preview: ClusterPreview) {
  const { clusters } = preview
  if (!clusters || !matchesPreview(preview, current)) {
    throw new Error('计算期间词库或阈值发生变化，请重新分组')
  }
  return editLibrary(current, draft => {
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
}
