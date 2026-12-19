import { copyLibrary } from './libraryDefaults'
import type { GroupKind, LibrarySnapshot, LibraryState, LookupResult, WordSnapshot, WordGroup } from '../types'
import { archiveDissolvedRelations, relationTable, repairRelations, restoreDeletedWord, undoPatch } from './relations'
import type { ReclusterRequest } from './similarity'
import { normalizeState } from './state'

export type DraftEdit<T> = (draft: LibraryState) => T & (T extends PromiseLike<unknown> ? never : unknown)
export type ManagedKind = GroupKind | 'word'

/** Validate a private draft before publishing it. Undo is relative to the latest library. */
export function editLibrary<T>(before: LibrarySnapshot, edit: DraftEdit<T>, recoverWordId?: string) {
  const draft = copyLibrary(before)
  const value = edit(draft)
  repairRelations(draft)
  archiveDissolvedRelations(before, draft)
  const after = normalizeState(draft, { relationsRepaired: true })

  function undo(current: LibrarySnapshot) {
    try {
      const state = normalizeState(undoPatch(before, after, current), { relationsRepaired: true })
      return { state, recovered: false }
    } catch (error) {
      if (!recoverWordId) throw error
      const state = normalizeState(restoreDeletedWord(before, current, recoverWordId))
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

export class StaleDefinition extends Error {
  constructor() { super('词条已更新或移除，请检查当前释义。') }
}

/** A late retry may update the definition, never later edits or the identity of the word. */
export function replaceDefinition(state: LibraryState, original: WordSnapshot, result: LookupResult) {
  const word = state.words[original.id]
  if (!word || word.text !== original.text || word.addedAt !== original.addedAt ||
      word.source !== original.source || word.gloss !== original.gloss || word.phonetic !== original.phonetic ||
      JSON.stringify(word.meanings) !== JSON.stringify(original.meanings)) {
    throw new StaleDefinition()
  }
  word.gloss = result.gloss
  word.phonetic = result.phonetic
  word.meanings = structuredClone(result.meanings)
}

export interface ClusterPreview {
  words: LibrarySnapshot['words']
  groups: LibrarySnapshot['groups']
  threshold: number
  clusters?: string[][]
}

export function reclusterRequest({ words, groups, threshold }: ClusterPreview): ReclusterRequest {
  return {
    words: Object.values(words).map(({ id, text, phonetic }) => ({ id, text, phonetic })),
    threshold,
    locked: Object.values(groups).filter(group => group.manual && group.wordIds.length > 1).map(group => group.wordIds),
  }
}

export function matchesPreview(preview: ClusterPreview | null, state: LibrarySnapshot, threshold = state.settings.threshold) {
  return preview?.words === state.words && preview.groups === state.groups && preview.threshold === threshold
}

/** Check object identity before cloning. A review-only stats update is safe. */
export function applyClusters(current: LibrarySnapshot, preview: ClusterPreview) {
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
