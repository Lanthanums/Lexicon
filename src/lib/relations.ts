import { copyLibrary } from './libraryDefaults'
import { normalizeEntryText } from './entryText'
import { RELATION_KINDS, type ArchivedRelation, type GroupKind, type GroupRef,
  type LibrarySnapshot, type LibraryState, type SynonymSet, type WordGroup } from '../types'

export type RelationData = Pick<LibrarySnapshot, 'words' | 'groups' | 'synonymSets' | 'customSets'>
export type RelationTarget = GroupRef | { kind: GroupKind; id?: undefined }

export const sameGroup = (a: GroupRef, b: GroupRef) => a.kind === b.kind && a.id === b.id

type Group = RelationData['groups'][string] | RelationData['synonymSets'][string]

/** Resolve an ordered membership against the current library, omitting removed words. */
export function memberWords(words: RelationData['words'], ids: readonly string[]) {
  return ids.map(id => words[id]).filter(Boolean)
}

export function relationTable(state: LibraryState, kind: GroupKind): Record<string, WordGroup | SynonymSet>
export function relationTable(state: RelationData, kind: GroupKind): Readonly<Record<string, Group>>
export function relationTable(state: RelationData, kind: GroupKind): Readonly<Record<string, Group>> {
  switch (kind) {
    case 'shape': return state.groups
    case 'synonym': return state.synonymSets
    case 'custom': return state.customSets ?? {}
  }
}

export function readRelation(state: RelationData, target: RelationTarget) {
  if (!target.id || target.kind === 'isolated') return undefined
  return relationTable(state, target.kind)[target.id]
}

function availableShapeId(groups: LibraryState['groups'], preferred: string): string {
  let id = preferred
  for (let suffix = 2; Object.hasOwn(groups, id); suffix++) id = `${preferred}-${suffix}`
  return id
}

// Most edits archive nothing. Index the history only when a candidate actually arrives.
function archiveWriter(state: LibraryState) {
  const byId = new Map<string, ArchivedRelation[]>()
  function index(item: ArchivedRelation) {
    const bucket = byId.get(item.id)
    if (bucket) bucket.push(item)
    else byId.set(item.id, [item])
  }

  function sameRecord(previous: ArchivedRelation, item: ArchivedRelation) {
    if (previous.kind) return JSON.stringify(previous) === JSON.stringify(item)
    // Untyped records used only the ID, notes and ordered members as their key.
    return previous.notes === item.notes && JSON.stringify(previous.wordIds) === JSON.stringify(item.wordIds)
  }

  return (item: ArchivedRelation, source: 'migration' | 'dissolution') => {
    const archive = (state.relationArchive ??= [])
    if (!byId.size) archive.forEach(index)
    const known = byId.get(item.id)
    // A legacy singleton must not replace a previous record of any kind.
    if (known && source === 'migration') return
    if (known?.some(previous => sameRecord(previous, item))) return
    archive.push(item)
    index(item)
  }
}

interface RepairOptions {
  migrate?: boolean
  newSingletonId?: (wordId: string) => string
}

/** Repair a private draft. Keep ordered memberships and historical singleton backing groups. */
export function repairRelations(state: LibraryState, {
  migrate = false, newSingletonId = wordId => 'single-' + wordId,
}: RepairOptions = {}): LibraryState {
  function validMembers(ids: string[]) {
    const ordered = ids.length > 1 ? [...new Set(ids)] : ids
    return ordered.filter(id => !!state.words[id])
  }

  // A real group wins even when its old singleton occurs earlier in the table.
  const shapes = Object.entries(state.groups)
  const memberships = new Map<string, string>()
  for (const [id, group] of shapes) {
    group.wordIds = validMembers(group.wordIds)
    if (group.wordIds.length < 2) continue
    group.kind = 'confusable'
    for (const wid of group.wordIds) {
      if (memberships.has(wid)) throw new Error('一个词只能属于一个形近组，请先移出原组')
      memberships.set(wid, id)
    }
  }
  for (const [id, group] of shapes) {
    if (group.wordIds.length > 1) continue
    const wid = group.wordIds[0]
    if (!group.wordIds.length || memberships.has(wid)) {
      delete state.groups[id]
      continue
    }
    memberships.set(wid, id)
    group.kind = 'single'
  }
  for (const word of Object.values(state.words)) {
    let gid = memberships.get(word.id)
    if (!gid) {
      // A singleton's original ID may now identify a multi-word group.
      gid = availableShapeId(state.groups, newSingletonId(word.id))
      state.groups[gid] = { id: gid, wordIds: [word.id], kind: 'single', manual: false, createdAt: word.addedAt }
    }
    word.groupId = gid
  }
  const archive = archiveWriter(state)
  for (const [id, original] of Object.entries(state.synonymSets)) {
    const ids = validMembers(original.wordIds)
    // Old drafts with one member retain their text, but are not active relations.
    if (ids.length < 2) {
      if (migrate) archive(original, 'migration')
      delete state.synonymSets[id]
    } else {
      original.wordIds = ids
    }
  }
  const customAssigned = new Set<string>()
  state.customSets ??= {}
  for (const [id, group] of Object.entries(state.customSets)) {
    group.wordIds = validMembers(group.wordIds)
    if (group.wordIds.length < 2) { delete state.customSets[id]; continue }
    for (const wid of group.wordIds) {
      if (customAssigned.has(wid)) throw new Error('一个词只能属于一个自定义组，请先移出原组')
      customAssigned.add(wid)
    }
  }
  return state
}

/** Keep group metadata when editing or deleting a member dissolves a relation. */
export function archiveDissolvedRelations(before: LibrarySnapshot, after: LibraryState): void {
  const archive = archiveWriter(after)
  for (const kind of RELATION_KINDS) {
    const next = relationTable(after, kind)
    for (const group of Object.values(relationTable(before, kind))) {
      if (group.wordIds.length < 2 || (next[group.id]?.wordIds.length ?? 0) > 1) continue
      if (!group.name && !group.notes && !group.provenance) continue
      archive({
        kind, id: group.id, name: group.name ?? '', notes: group.notes ?? '',
        wordIds: [...group.wordIds], createdAt: group.createdAt, provenance: group.provenance,
      }, 'dissolution')
    }
  }
}

export function undoPatch(before: LibrarySnapshot, after: LibrarySnapshot, current: LibrarySnapshot): LibraryState {
  const restored = copyLibrary(current)
  const currentTexts = new Set(Object.values(current.words).map(word => normalizeEntryText(word.text)))
  for (const word of Object.values(before.words)) {
    if (!after.words[word.id] && !current.words[word.id] && currentTexts.has(normalizeEntryText(word.text))) {
      throw new Error('已存在同名词，请在管理页检查；后续录入已保留。')
    }
  }
  for (const section of ['words','groups','synonymSets','customSets','stats'] as const) {
    const keys = new Set([...Object.keys(before[section] ?? {}), ...Object.keys(after[section] ?? {})])
    for (const id of keys) {
      const prior = before[section]?.[id], next = after[section]?.[id]
      if (JSON.stringify(prior) === JSON.stringify(next)) continue
      if (JSON.stringify(current[section]?.[id]) !== JSON.stringify(next)) throw new Error('相关词条已发生其他更改，无法安全撤销；当前数据已保留')
      if (section === 'customSets') restored.customSets ??= {}
      if (prior === undefined) delete restored[section]![id]
      else (restored[section] as Record<string, unknown>)[id] = structuredClone(prior)
    }
  }
  // Only undo archive entries created by this action. Preserve newer entries.
  const priorArchive = new Set((before.relationArchive ?? []).map(item => JSON.stringify(item)))
  const additions = new Set((after.relationArchive ?? []).map(item => JSON.stringify(item)).filter(key => !priorArchive.has(key)))
  if (additions.size && restored.relationArchive) {
    restored.relationArchive = restored.relationArchive.filter(item => !additions.has(JSON.stringify(item)))
    if (!restored.relationArchive.length) delete restored.relationArchive
  }
  repairRelations(restored)
  return restored
}

/** Preserve deleted content without overwriting later relationship edits. */
export function restoreDeletedWord(before: LibrarySnapshot, current: LibrarySnapshot, id: string): LibraryState {
  const original = before.words[id]
  if (!original || current.words[id] || Object.values(current.words).some(w => normalizeEntryText(w.text) === normalizeEntryText(original.text))) {
    throw new Error('已存在同名词或该词已恢复，请在管理页检查；后续编辑已保留。')
  }
  const next = copyLibrary(current)
  const groupId = availableShapeId(next.groups, `recovered-${id}`)
  next.words[id] = structuredClone({ ...original, groupId, meanings: [...original.meanings] })
  next.groups[groupId] = { id: groupId, wordIds: [id], kind: 'single', manual: true, createdAt: Date.now() }
  if (before.stats[id]) next.stats[id] = structuredClone(before.stats[id])
  return next
}
