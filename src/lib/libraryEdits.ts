import { findEntryWord, indexEntryWords, normalizeEntryText } from './entryText'
import { copyLibrary } from './libraryDefaults'
import type {
  GroupKind,
  LibrarySnapshot,
  LibraryState,
  LookupResult,
  WordSnapshot,
  WordGroup,
} from '../types'
import { archiveDissolvedRelations, availableSingletonId, freshGroupId, relationTable, repairRelations, type RelationData } from './relations'
import type { ReclusterRequest } from './similarity'
import { normalizeState, validateLibraryTables } from './state'

// Only the five tables restored by undo are writable by synchronous commands.
export type ManagedTables = Pick<LibraryState, keyof RelationData | 'stats'>
export type DraftEdit<T> = (draft: ManagedTables) =>
  T & (T extends PromiseLike<unknown> ? never : unknown)
export type ManagedKind = GroupKind | 'word'

interface EditOptions {
  recoverWordId?: string
  newSingletonId?: () => string
}

// Both synchronous edits and an asynchronously planned entry own a private draft.
// Complete it once, against the snapshot it will replace.
export function finalizeLibraryDraft(before: LibrarySnapshot, draft: LibraryState, newSingletonId?: () => string) {
  repairRelations(draft, { newSingletonId })
  archiveDissolvedRelations(before, draft)
  return validateLibraryTables(draft, 'repaired')
}

/** Validate a private draft before publishing it. Undo is relative to the latest library. */
export function editLibrary<T>(
  before: LibrarySnapshot, edit: DraftEdit<T>, { recoverWordId, newSingletonId }: EditOptions = {},
) {
  const draft = copyLibrary(before)
  const value = edit(draft)
  const after = finalizeLibraryDraft(before, draft, newSingletonId)

  function undo(current: LibrarySnapshot) {
    try {
      const state = validateLibraryTables(undoPatch(before, after, current), 'repaired')
      return { state, recovered: false }
    } catch (error) {
      if (!recoverWordId) throw error
      const state = restoreDeletedWord(before, current, recoverWordId)
      return { state, recovered: true }
    }
  }
  return { value, after, undo }
}

function undoTable<T>(
  before: Readonly<Record<string, T>>,
  after: Readonly<Record<string, T>>,
  current: Readonly<Record<string, T>>,
): Readonly<Record<string, T>> {
  const priorIds = Object.keys(before)
  const nextIds = Object.keys(after)
  // There can be no conflict in a table that has not changed. Keep the order
  // of surviving keys. Previously deleted keys are appended by the patch below.
  if (
    current === after &&
    priorIds.length === nextIds.length &&
    priorIds.every((id, i) => id === nextIds[i])
  ) {
    return before
  }

  const restored = { ...current }
  for (const id of new Set([...priorIds, ...nextIds])) {
    const prior = before[id]
    const next = after[id]
    if (prior === next) continue
    if (current !== after) {
      const expected = JSON.stringify(next)
      if (JSON.stringify(prior) === expected) continue
      if (JSON.stringify(current[id]) !== expected) {
        throw new Error('相关词条已发生其他更改，无法安全撤销；当前数据已保留')
      }
    }
    if (prior === undefined) delete restored[id]
    else restored[id] = prior
  }
  return restored
}

function undoPatch(before: LibrarySnapshot, after: LibrarySnapshot, current: LibrarySnapshot): LibraryState {
  let currentTexts: ReturnType<typeof indexEntryWords> | undefined
  for (const word of Object.values(before.words)) {
    if (after.words[word.id] || current.words[word.id]) continue
    currentTexts ??= indexEntryWords(current)
    if (currentTexts.has(normalizeEntryText(word.text))) {
      throw new Error('已存在同名词，请在管理页检查；后续录入已保留。')
    }
  }
  // Compare first and clone once. A conflict does not need a private copy.
  const restored = copyLibrary({
    ...current,
    words: undoTable(before.words, after.words, current.words),
    groups: undoTable(before.groups, after.groups, current.groups),
    synonymSets: undoTable(before.synonymSets, after.synonymSets, current.synonymSets),
    customSets: undoTable(before.customSets ?? {}, after.customSets ?? {}, current.customSets ?? {}),
    stats: undoTable(before.stats, after.stats, current.stats),
  })
  // Reconciliation appends unique rows. A later undo can remove or reorder
  // older rows, so locate our additions by content in the current archive.
  const added = after.relationArchive?.slice(before.relationArchive?.length ?? 0)
  if (added?.length && restored.relationArchive) {
    const ids = new Set(added.map(item => item.id))
    const records = new Set(added.map(item => JSON.stringify(item)))
    restored.relationArchive = restored.relationArchive.filter(
      item => !ids.has(item.id) || !records.has(JSON.stringify(item)),
    )
    if (!restored.relationArchive.length) delete restored.relationArchive
  }
  return repairRelations(restored)
}

/** A conflicting deletion can still recover the word without overwriting later relationship edits. */
function restoreDeletedWord(before: LibrarySnapshot, current: LibrarySnapshot, id: string) {
  const original = before.words[id]
  if (!original || current.words[id] || findEntryWord(Object.values(current.words), original.text)) {
    throw new Error('已存在同名词或该词已恢复，请在管理页检查；后续编辑已保留。')
  }
  const groupId = availableSingletonId(current.groups, id, `recovered-${id}`)
  const group: WordGroup = { id: groupId, wordIds: [id], kind: 'single', manual: true, createdAt: Date.now() }
  // normalizeState owns the one deep copy. These tables still borrow their source rows.
  return normalizeState({
    ...current,
    words: { ...current.words, [id]: { ...original, groupId } },
    groups: { ...current.groups, [groupId]: group },
    stats: before.stats[id] ? { ...current.stats, [id]: before.stats[id] } : current.stats,
  })
}

export function deleteManagedItem(draft: ManagedTables, kind: ManagedKind, id: string) {
  if (kind === 'word') {
    delete draft.words[id]
    delete draft.stats[id]
  } else {
    delete relationTable(draft, kind)[id]
  }
}

export class StaleDefinition extends Error {
  constructor() {
    super('词典或词条已变化，请检查当前释义。')
  }
}

/** A late retry may update the definition, never later edits or the identity of the word. */
export function replaceDefinition(state: Pick<LibraryState, 'words'>, original: WordSnapshot, result: LookupResult) {
  const word = state.words[original.id]
  if (
    !word ||
    word.text !== original.text ||
    word.addedAt !== original.addedAt ||
    word.source !== original.source ||
    word.gloss !== original.gloss ||
    word.phonetic !== original.phonetic ||
    JSON.stringify(word.meanings) !== JSON.stringify(original.meanings)
  ) {
    throw new StaleDefinition()
  }
  word.gloss = result.gloss
  word.phonetic = result.phonetic
  word.meanings = structuredClone(result.meanings)
}

export interface ClusterSource {
  words: LibrarySnapshot['words']
  groups: LibrarySnapshot['groups']
  threshold: number
}

export interface ClusterPreview extends ClusterSource {
  clusters: string[][]
}

function isLocked(group: LibrarySnapshot['groups'][string]) {
  return group.manual && group.wordIds.length > 1
}

export function reclusterRequest({ words, groups, threshold }: ClusterSource): ReclusterRequest {
  return {
    words: Object.values(words).map(({ id, text, phonetic }) => ({ id, text, phonetic })),
    threshold,
    locked: Object.values(groups)
      .filter(isLocked)
      .map((group) => group.wordIds),
  }
}

export function matchesPreview(
  preview: ClusterSource | null,
  state: LibrarySnapshot,
  threshold = state.settings.threshold,
) {
  return preview?.words === state.words && preview.groups === state.groups && preview.threshold === threshold
}

// A complete membership can retain its ID and notes even if the result lists it in a different order.
function retainedGroup({ words, groups }: Pick<ClusterSource, 'words' | 'groups'>, ids: string[]) {
  const group = groups[words[ids[0]].groupId]
  return group.wordIds.length === ids.length && ids.every(id => words[id].groupId === group.id)
    ? group : undefined
}

/** A worker must return a partition. Never let ordinary draft repair fill a gap in its result. */
export function inspectClusters(
  source: ClusterSource, clusters: unknown,
): (ClusterPreview & { multi: number; grouped: number }) | null {
  const { words, groups, threshold } = source
  if (!Array.isArray(clusters)) return null
  const remaining = new Set(Object.keys(words))
  let multi = 0
  let grouped = 0
  for (const ids of clusters) {
    if (!Array.isArray(ids) || !ids.length) return null
    for (const id of ids) if (!remaining.delete(id)) return null
    if (!retainedGroup(source, ids) && ids.some(id => isLocked(groups[words[id].groupId]))) return null
    if (ids.length > 1) {
      multi++
      grouped += ids.length
    }
  }
  return remaining.size ? null : { words, groups, threshold, clusters, multi, grouped }
}

/** Check object identity before cloning. A review-only stats update is safe. */
export function applyClusters(current: LibrarySnapshot, preview: ClusterPreview) {
  const { clusters } = preview
  if (!clusters || !matchesPreview(preview, current)) {
    throw new Error('计算期间词库或阈值发生变化，请重新分组')
  }
  if (!inspectClusters(preview, clusters)) throw new Error('分组预览无效，请重新计算')
  return editLibrary(current, (draft) => {
    const groups: Record<string, WordGroup> = {}
    for (const cluster of clusters) {
      const group = retainedGroup(draft, cluster) ?? {
        id: freshGroupId(groups, draft.groups), manual: false, createdAt: Date.now(),
      }
      groups[group.id] = { ...group, wordIds: cluster, kind: cluster.length > 1 ? 'confusable' : 'single' }
    }
    draft.groups = groups
  })
}
