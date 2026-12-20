import { RELATION_KINDS, type ArchivedRelation, type GroupKind, type GroupRef,
  type LibrarySnapshot, type LibraryState, type SynonymSet, type WordGroup } from '../types'

// Commands change group membership. Reconciliation owns the reverse links on words.
export type GroupDraft = Pick<LibraryState, 'groups' | 'synonymSets' | 'customSets'> & Pick<LibrarySnapshot, 'words'>
export type RelationData = Pick<LibrarySnapshot, keyof GroupDraft>
export type RelationTarget = GroupRef | { kind: GroupKind; id?: undefined }

export const sameGroup = (a: GroupRef, b: GroupRef) => a.kind === b.kind && a.id === b.id

type Group = RelationData['groups'][string] | RelationData['synonymSets'][string]

/** Resolve an ordered membership against the current library, omitting removed words. */
export function memberWords(words: RelationData['words'], ids: readonly string[]) {
  return ids.map(id => words[id]).filter(Boolean)
}

export function relationTable(state: GroupDraft, kind: GroupKind): Record<string, WordGroup | SynonymSet>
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

type GroupTable = Readonly<Record<string, Group>>

// One sequence per prefix and relation kind. A word can introduce several new senses.
export function groupIdSequence(groups: GroupTable, prefix: string, reserved?: GroupTable) {
  let count = 0
  return () => {
    let id: string
    do {
      count++
      id = count === 1 ? prefix : `${prefix}-${count}`
    } while (Object.hasOwn(groups, id) || (reserved && Object.hasOwn(reserved, id)))
    return id
  }
}

// While replacing a table, reserve even the old IDs that have not been visited yet.
export function freshGroupId(groups: GroupTable, reserved?: GroupTable) {
  return groupIdSequence(groups, crypto.randomUUID(), reserved)()
}

/** Old groups can retain a singleton ID after a merge or deletion. */
export function availableSingletonId(groups: LibrarySnapshot['groups'], wordId: string, preferred = 'single-' + wordId) {
  return groupIdSequence(groups, preferred)()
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

function validMembers(words: RelationData['words'], ids: readonly string[], distinct = false) {
  const ordered = !distinct && ids.length > 1 ? [...new Set(ids)] : ids
  return ordered.filter(id => !!words[id])
}

// Only shapes have singleton backing groups and a reverse link from each word.
function repairShapes(
  { words, groups }: Pick<LibraryState, 'words' | 'groups'>,
  newSingletonId: RepairOptions['newSingletonId'],
) {
  // A real group wins even when its old singleton occurs earlier in the table.
  const shapes = Object.entries(groups)
  const memberships = new Map<string, string>()
  for (const [id, group] of shapes) {
    group.wordIds = validMembers(words, group.wordIds)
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
      delete groups[id]
      continue
    }
    memberships.set(wid, id)
    group.kind = 'single'
  }
  for (const word of Object.values(words)) {
    let gid = memberships.get(word.id)
    if (!gid) {
      gid = availableSingletonId(groups, word.id, newSingletonId?.(word.id))
      groups[gid] = { id: gid, wordIds: [word.id], kind: 'single', manual: false, createdAt: word.addedAt }
    }
    word.groupId = gid
  }
}

/** Repair a private draft. Keep ordered memberships and historical singleton backing groups. */
export function repairRelations(state: LibraryState, { migrate, newSingletonId }: RepairOptions = {}): LibraryState {
  repairShapes(state, newSingletonId)
  return reconcileSets(state, migrate ? 'migration' : 'edit')
}

/** The decoder has already verified unique coverage and every reverse link, and deduplicated sets. */
export function restoreValidatedRelations(state: LibraryState) {
  for (const [id, group] of Object.entries(state.groups)) {
    if (!group.wordIds.length) delete state.groups[id]
    else group.kind = group.wordIds.length === 1 ? 'single' : 'confusable'
  }
  return reconcileSets(state, 'import')
}

function reconcileSets(state: LibraryState, source: 'edit' | 'migration' | 'import') {
  const archive = archiveWriter(state)
  const members = (group: SynonymSet) => validMembers(state.words, group.wordIds, source === 'import')
  for (const [id, original] of Object.entries(state.synonymSets)) {
    const ids = members(original)
    // Old drafts with one member retain their text, but are not active relations.
    if (ids.length < 2) {
      if (source !== 'edit') archive(original, 'migration')
      delete state.synonymSets[id]
    } else {
      original.wordIds = ids
    }
  }
  const customAssigned = new Set<string>()
  state.customSets ??= {}
  for (const [id, group] of Object.entries(state.customSets)) {
    group.wordIds = members(group)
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
